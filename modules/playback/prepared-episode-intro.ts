import { catalogConnection } from "../media-items/cloud-catalog.ts";
import { reportFailure } from "../observability/report-failure.ts";
import { TorBoxClient } from "../torbox/client.ts";
import { communityIntroForRuntime, lookupTheIntroDb, theIntroDbEpisode, type CommunityIntroReference } from "./theintrodb.ts";

const recentCutoff = () => new Date(Date.now() - 7 * 24 * 60 * 60_000).toISOString();
const torboxSource = /^source_torbox_\d+_\d+$/;

export async function readPreparedEpisodeIntro(itemId: string, sourceId: string, account: string | undefined, durationMs?: number) {
  if (process.env.NOVI_CATALOG_STORE !== "supabase" || !account || !torboxSource.test(sourceId)) return;
  try {
    const { client, serverId } = catalogConnection();
    const { data, error } = await client.from("novi_prepared_episode_intros")
      .select("start_seconds,end_seconds,duration_seconds,allow_approximation")
      .eq("server_id", serverId).eq("account_scope", account).eq("item_id", itemId).eq("source_id", sourceId)
      .gte("checked_at", recentCutoff()).abortSignal(AbortSignal.timeout(750)).maybeSingle();
    if (error || !data) return;
    return communityIntroForRuntime({ startSeconds: data.start_seconds, endSeconds: data.end_seconds, durationSeconds: data.duration_seconds,
      allowApproximation: data.allow_approximation === true }, durationMs ?? Math.round(data.duration_seconds * 1000));
  } catch { /* The ordinary marker lookup remains available. */ }
}

export async function savePreparedEpisodeIntro(itemId: string, sourceId: string, account: string | undefined, reference: CommunityIntroReference) {
  if (process.env.NOVI_CATALOG_STORE !== "supabase" || !account || !torboxSource.test(sourceId)) return;
  try {
    const { client, serverId } = catalogConnection();
    await client.from("novi_prepared_episode_intros").upsert({
      server_id: serverId, account_scope: account, item_id: itemId, source_id: sourceId,
      start_seconds: reference.startSeconds, end_seconds: reference.endSeconds, duration_seconds: reference.durationSeconds,
      allow_approximation: reference.allowApproximation, checked_at: new Date().toISOString(),
    }).abortSignal(AbortSignal.timeout(750));
  } catch { /* Marker persistence is optional. */ }
}

export async function prepareEpisodeIntro(itemId: string, account: string, streamHref: string | undefined, deadline: number) {
  const match = /^\/watch\/(\d+)\/(\d+)(?:\?|$)/.exec(streamHref ?? "");
  const episode = theIntroDbEpisode(itemId);
  if (!episode || !match || process.env.NOVI_CATALOG_STORE !== "supabase" || deadline - Date.now() < 6500) return;
  const [, torrent, file] = match;
  const sourceId = `source_torbox_${torrent}_${file}`;
  if (await readPreparedEpisodeIntro(itemId, sourceId, account)) return;
  try {
    const duration = await new TorBoxClient().getVideoDuration(Number(torrent), Number(file), "torrent", AbortSignal.timeout(2000));
    if (!duration || duration < 10 || duration > 21600 || deadline - Date.now() < 4750) return;
    const durationMs = Math.round(duration * 1000);
    const result = await lookupTheIntroDb(episode, durationMs);
    if (result.status === "unavailable" && result.providerDiagnostics && !result.fromCache) await reportFailure({
      code: result.httpStatus === 429 ? "introdb.rate_limited" : "introdb.lookup_unavailable",
      category: "playback", severity: "warning", subject: itemId,
      message: "TheIntroDB lookup was unavailable.",
      detail: { reason: result.reason, httpStatus: result.httpStatus ?? null, durationMs, mode: "next-episode", ...result.providerDiagnostics },
    });
    const reference = result.status === "matched" || result.status === "version-mismatch" ? result.reference : undefined;
    if (!reference) return;
    await savePreparedEpisodeIntro(itemId, sourceId, account, reference);
  } catch { /* Marker preparation is optional and can't fail the episode. */ }
}
