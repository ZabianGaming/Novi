import { catalogConnection } from "../media-items/cloud-catalog.ts";
import { reportFailure } from "../observability/report-failure.ts";
import { TorBoxClient } from "../torbox/client.ts";
import { communityIntroForRuntime, lookupTheIntroDb, theIntroDbEpisode, type CommunityIntroReference } from "./theintrodb.ts";

const recentCutoff = () => new Date(Date.now() - 7 * 24 * 60 * 60_000).toISOString();
const torboxSource = /^source_torbox_\d+_\d+$/;

type IntroPreparationOutcome = "unsupported" | "deadline" | "saved-marker" | "runtime-unavailable" | "no-marker" | "saved" | "save-failed" | "failed";
export interface IntroPreparationMeasurement {
  outcome: IntroPreparationOutcome;
  elapsedMs: number;
  requests: { markerRead: number; torbox: number; provider: number; markerWrite: number };
  providerStatus: string | null;
  providerHttpStatus: number | null;
  providerCache: "hit" | "cooldown" | null;
  retryAfterSeconds: number | null;
}

export async function readPreparedEpisodeIntro(itemId: string, sourceId: string, account: string | undefined, durationMs?: number, fetcher?: typeof fetch) {
  if (process.env.NOVI_CATALOG_STORE !== "supabase" || !account || !torboxSource.test(sourceId)) return;
  try {
    const { client, serverId } = catalogConnection(fetcher);
    const { data, error } = await client.from("novi_prepared_episode_intros")
      .select("start_seconds,end_seconds,duration_seconds,allow_approximation")
      .eq("server_id", serverId).eq("account_scope", account).eq("item_id", itemId).eq("source_id", sourceId)
      .gte("checked_at", recentCutoff()).abortSignal(AbortSignal.timeout(750)).maybeSingle();
    if (error || !data) return;
    return communityIntroForRuntime({ startSeconds: data.start_seconds, endSeconds: data.end_seconds, durationSeconds: data.duration_seconds,
      allowApproximation: data.allow_approximation === true }, durationMs ?? Math.round(data.duration_seconds * 1000));
  } catch { /* The ordinary marker lookup remains available. */ }
}

export async function savePreparedEpisodeIntro(itemId: string, sourceId: string, account: string | undefined, reference: CommunityIntroReference, fetcher?: typeof fetch) {
  if (process.env.NOVI_CATALOG_STORE !== "supabase" || !account || !torboxSource.test(sourceId)) return false;
  try {
    const { client, serverId } = catalogConnection(fetcher);
    const { error } = await client.from("novi_prepared_episode_intros").upsert({
      server_id: serverId, account_scope: account, item_id: itemId, source_id: sourceId,
      start_seconds: reference.startSeconds, end_seconds: reference.endSeconds, duration_seconds: reference.durationSeconds,
      allow_approximation: reference.allowApproximation, checked_at: new Date().toISOString(),
    }).abortSignal(AbortSignal.timeout(750));
    return !error;
  } catch { return false; }
}

export async function prepareEpisodeIntro(itemId: string, account: string, streamHref: string | undefined, deadline: number): Promise<IntroPreparationMeasurement> {
  const started = performance.now();
  const requests = { markerRead: 0, torbox: 0, provider: 0, markerWrite: 0 };
  const countedFetch = (stage: keyof typeof requests): typeof fetch => (input, init) => {
    requests[stage]++;
    return fetch(input, init);
  };
  let providerStatus: string | null = null;
  let providerHttpStatus: number | null = null;
  let providerCache: IntroPreparationMeasurement["providerCache"] = null;
  let retryAfterSeconds: number | null = null;
  const finish = (outcome: IntroPreparationOutcome): IntroPreparationMeasurement => ({
    outcome, elapsedMs: Math.round(performance.now() - started), requests, providerStatus, providerHttpStatus, providerCache, retryAfterSeconds,
  });
  const match = /^\/watch\/(\d+)\/(\d+)(?:\?|$)/.exec(streamHref ?? "");
  const episode = theIntroDbEpisode(itemId);
  if (!episode || !match || process.env.NOVI_CATALOG_STORE !== "supabase") return finish("unsupported");
  if (deadline - Date.now() < 6500) return finish("deadline");
  const [, torrent, file] = match;
  const sourceId = `source_torbox_${torrent}_${file}`;
  if (await readPreparedEpisodeIntro(itemId, sourceId, account, undefined, countedFetch("markerRead"))) return finish("saved-marker");
  try {
    const duration = await new TorBoxClient(countedFetch("torbox")).getVideoDuration(Number(torrent), Number(file), "torrent", AbortSignal.timeout(2000));
    if (!duration || duration < 10 || duration > 21600) return finish("runtime-unavailable");
    if (deadline - Date.now() < 4750) return finish("deadline");
    const durationMs = Math.round(duration * 1000);
    const result = await lookupTheIntroDb(episode, durationMs, countedFetch("provider"));
    providerStatus = result.status;
    if (result.status === "unavailable") {
      providerHttpStatus = result.httpStatus ?? null;
      providerCache = result.fromCache ? "hit" : result.reason === "cooldown" ? "cooldown" : null;
      const retry = result.providerDiagnostics?.retryAfterSeconds;
      if (typeof retry === "number") retryAfterSeconds = retry;
    } else if (!requests.provider) providerCache = "hit";
    if (result.status === "unavailable" && result.providerDiagnostics && !result.fromCache) await reportFailure({
      code: result.httpStatus === 429 ? "introdb.rate_limited" : "introdb.lookup_unavailable",
      category: "playback", severity: "warning", subject: itemId,
      message: "TheIntroDB lookup was unavailable.",
      detail: { reason: result.reason, httpStatus: result.httpStatus ?? null, durationMs, mode: "next-episode", ...result.providerDiagnostics },
    });
    const reference = result.status === "matched" || result.status === "version-mismatch" ? result.reference : undefined;
    if (!reference) return finish("no-marker");
    const saved = await savePreparedEpisodeIntro(itemId, sourceId, account, reference, countedFetch("markerWrite"));
    return finish(saved ? "saved" : "save-failed");
  } catch { return finish("failed"); }
}
