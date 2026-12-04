import { serverStoreConfigured } from "../deployment/server-store.ts";
import { catalogConnection } from "../media-items/cloud-catalog.ts";
import { reportFailure } from "../observability/report-failure.ts";
import { currentRequestLifetime } from "../observability/request-lifetime.ts";
import { TorBoxClient } from "../torbox/client.ts";
import { TvdbClient } from "../tvdb/client.ts";
import { playbackRpc } from "./cloud-session-store.ts";
import { readFingerprintedIntro } from "./fingerprinted-intro.ts";
import { communityIntroForRuntime, theIntroDbEpisode, type CommunityIntroReference } from "./theintrodb.ts";
import { INTRODB_APP_PROVIDER, lookupIntroDbApp } from "./introdb-app.ts";
import { readSeriesIntroDefault, seriesIntroForRuntime } from "./series-intro-default.ts";

const recentCutoff = () => new Date(Date.now() - 7 * 24 * 60 * 60_000).toISOString();
const torboxSource = /^source_torbox_(\d+)_(\d+)$/;
type IntroSource = { itemId: string; sourceId: string; account: string; imdbId?: string | null };
type IntroRetry = IntroSource & { durationMs: number };
type PlaybackOwner = { id: string; userId: string };

type IntroPreparationOutcome = "unsupported" | "deadline" | "saved-marker" | "runtime-unavailable" | "no-marker" | "saved" | "save-failed" | "failed";
export interface IntroPreparationMeasurement {
  outcome: IntroPreparationOutcome;
  elapsedMs: number;
  requests: { markerRead: number; torbox: number; provider: number; markerWrite: number; retryWrite: number };
  providerStatus: string | null;
  providerReason: string | null;
  providerHttpStatus: number | null;
  providerCache: "hit" | "cooldown" | null;
  retryAfterSeconds: number | null;
  retryScheduled: boolean;
}

export async function readPreparedEpisodeIntro(itemId: string, sourceId: string, account: string | undefined, durationMs?: number, fetcher?: typeof fetch) {
  if (!serverStoreConfigured() || !account || !torboxSource.test(sourceId)) return;
  try {
    const { client, serverId } = catalogConnection(fetcher);
    const { data, error } = await client.from("novi_prepared_episode_intros")
      .select("start_seconds,end_seconds,duration_seconds,allow_approximation,provider")
      .eq("server_id", serverId).eq("account_scope", account).eq("item_id", itemId).eq("source_id", sourceId)
      .gte("checked_at", recentCutoff()).abortSignal(AbortSignal.timeout(750)).maybeSingle();
    if (error || !data) return;
    const marker = communityIntroForRuntime({ startSeconds: data.start_seconds, endSeconds: data.end_seconds, durationSeconds: data.duration_seconds,
      allowApproximation: data.allow_approximation === true }, durationMs ?? Math.round(data.duration_seconds * 1000));
    return marker ? { ...marker, provider: data.provider } : undefined;
  } catch { /* The ordinary marker lookup remains available. */ }
}

export async function savePreparedEpisodeIntro(itemId: string, sourceId: string, account: string | undefined, reference: CommunityIntroReference, fetcher?: typeof fetch) {
  if (!serverStoreConfigured() || !account || !torboxSource.test(sourceId)) return false;
  try {
    const { client, serverId } = catalogConnection(fetcher);
    const { error } = await client.from("novi_prepared_episode_intros").upsert({
      server_id: serverId, account_scope: account, item_id: itemId, source_id: sourceId,
      start_seconds: reference.startSeconds, end_seconds: reference.endSeconds, duration_seconds: reference.durationSeconds,
      allow_approximation: reference.allowApproximation, checked_at: new Date().toISOString(), provider: INTRODB_APP_PROVIDER,
    }).abortSignal(AbortSignal.timeout(750));
    return !error;
  } catch { return false; }
}

export function prepareEpisodeIntro(itemId: string, account: string, streamHref: string | undefined, deadline: number, owner?: PlaybackOwner, imdbId?: string | null) {
  const match = /^\/watch\/(\d+)\/(\d+)(?:\?|$)/.exec(streamHref ?? "");
  return measureIntro({ itemId, account, imdbId, sourceId: match ? `source_torbox_${match[1]}_${match[2]}` : "" }, deadline, { owner });
}

async function measureIntro({ itemId, account, sourceId, imdbId }: IntroSource, deadline: number,
    { owner, knownDurationMs }: { owner?: PlaybackOwner; knownDurationMs?: number }): Promise<IntroPreparationMeasurement> {
  const started = performance.now();
  const requests = { markerRead: 0, torbox: 0, provider: 0, markerWrite: 0, retryWrite: 0 };
  const countedFetch = (stage: keyof typeof requests): typeof fetch => (input, init) => {
    requests[stage]++;
    return fetch(input, init);
  };
  let providerStatus: string | null = null;
  let providerReason: string | null = null;
  let providerHttpStatus: number | null = null;
  let providerCache: IntroPreparationMeasurement["providerCache"] = null;
  let retryAfterSeconds: number | null = null;
  let retryScheduled = false;
  const finish = (outcome: IntroPreparationOutcome): IntroPreparationMeasurement => ({
    outcome, elapsedMs: Math.round(performance.now() - started), requests, providerStatus, providerReason,
    providerHttpStatus, providerCache, retryAfterSeconds, retryScheduled,
  });
  const match = torboxSource.exec(sourceId);
  const episode = theIntroDbEpisode(itemId);
  if (!episode || !match || !serverStoreConfigured()) return finish("unsupported");
  if (deadline - Date.now() < 6500) return finish("deadline");
  const [, torrent, file] = match;
  const read = countedFetch("markerRead");
  const seriesDefault = await readSeriesIntroDefault(episode.series, read);
  if ((seriesDefault && (knownDurationMs === undefined || seriesIntroForRuntime(seriesDefault, knownDurationMs))) ||
      await readPreparedEpisodeIntro(itemId, sourceId, account, knownDurationMs, read) ||
      await readFingerprintedIntro(itemId, sourceId, account, knownDurationMs, undefined, read)) return finish("saved-marker");
  try {
    const identity = imdbId === undefined ? await new TvdbClient().getSeriesImdbId(episode.series) : imdbId;
    if (!identity) return finish("no-marker");
    let durationMs = knownDurationMs;
    if (durationMs === undefined) {
      const duration = await new TorBoxClient(countedFetch("torbox")).getVideoDuration(Number(torrent), Number(file), "torrent", AbortSignal.timeout(2000));
      if (!duration || duration < 10 || duration > 21600) return finish("runtime-unavailable");
      durationMs = Math.round(duration * 1000);
    }
    if (deadline - Date.now() < 4750) return finish("deadline");
    const result = await lookupIntroDbApp({ ...episode, imdbId: identity }, durationMs, countedFetch("provider"));
    providerStatus = result.status;
    if (result.status === "unavailable") {
      providerReason = result.reason;
      providerHttpStatus = result.httpStatus ?? null;
      providerCache = result.fromCache ? "hit" : result.reason === "cooldown" ? "cooldown" : null;
      retryAfterSeconds = result.retryAfterSeconds ?? null;
      if (owner && result.retryAt !== undefined) retryScheduled = await scheduleIntroRetry(owner,
        { itemId, sourceId, account, durationMs, imdbId: identity }, result.retryAt, countedFetch("retryWrite"));
    } else if (!requests.provider) providerCache = "hit";
    if (result.status === "unavailable" && !result.fromCache && result.reason !== "cooldown") await reportFailure({
      code: result.httpStatus === 429 ? "introdb.rate_limited" : "introdb.lookup_unavailable",
      category: "playback", severity: "warning", subject: itemId,
      message: "IntroDB.app lookup was unavailable.",
      detail: { reason: result.reason, httpStatus: result.httpStatus ?? null, durationMs, provider: INTRODB_APP_PROVIDER,
        mode: knownDurationMs === undefined ? "next-episode" : "next-episode-retry", retryAfterSeconds },
    });
    if (result.status !== "matched") return finish("no-marker");
    const saved = await savePreparedEpisodeIntro(itemId, sourceId, account, result.reference, countedFetch("markerWrite"));
    return finish(saved ? "saved" : "save-failed");
  } catch { return finish("failed"); }
}

async function scheduleIntroRetry(owner: PlaybackOwner, retry: IntroRetry, retryAt: number, fetcher: typeof fetch) {
  try {
    const { client, serverId } = catalogConnection(fetcher);
    const { data, error } = await client.from("novi_playback_sessions")
      .update({ next_intro_retry: retry, next_intro_retry_at: new Date(retryAt).toISOString() })
      .eq("server_id", serverId).eq("id", owner.id).eq("user_id", owner.userId)
      .in("state", ["playing", "paused"]).is("next_intro_retry", null)
      .select("id").abortSignal(AbortSignal.timeout(750)).maybeSingle();
    return !error && Boolean(data);
  } catch { return false; }
}

/** A due heartbeat claims the retry once across Worker isolates. */
export function retryNextEpisodeIntroInBackground(id: string, userId: string) {
  const lifetime = currentRequestLifetime();
  if (!lifetime) return;
  const run = async () => {
    const retry = await playbackRpc<IntroRetry | null>("novi_claim_next_intro_retry", { p_id: id, p_user_id: userId });
    if (!retry || !Number.isSafeInteger(retry.durationMs) || retry.durationMs < 10_000 || retry.durationMs > 21_600_000) return;
    const details = await measureIntro(retry, Date.now() + 10_000, { knownDurationMs: retry.durationMs });
    console.info({ event: "playback.next_episode_intro_retry", sessionId: id, itemId: retry.itemId, ...details });
  };
  try { lifetime.waitUntil(run().catch(() => undefined)); } catch { /* Retry cannot interrupt a heartbeat. */ }
}
