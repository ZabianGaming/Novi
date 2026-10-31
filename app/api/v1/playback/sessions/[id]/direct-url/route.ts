import { claimDirectRenewal } from "@/modules/playback/direct-renewal";
import { directLinkRefreshSeconds } from "@/modules/torbox/link-lifetime";
import { cloudPlaybackEnabled, PlaybackStorageError } from "@/modules/playback/cloud-session-store";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { sessionId } from "@/modules/domain/ids";
import { D1PlaybackSessionRepository } from "@/modules/playback/session-repository";
import { getRuntimeBindings } from "@/modules/runtime";
import { TorBoxClientError, assertBrowserSafeTorBoxUrl } from "@/modules/torbox/client";
import { getGuardedTorBoxSource, TorBoxStreamGuardError } from "@/modules/torbox/stream-guard";
import { sourceRecord, SourceStorageError } from "@/modules/media-sources/cloud-store";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to renew playback.");
  const database = getRuntimeBindings().DB;
  if (!database && !cloudPlaybackEnabled()) return problem(503, "playback_storage_unavailable", "Playback storage is unavailable.");
  let id: string;
  try { id = sessionId((await context.params).id); }
  catch { return problem(400, "invalid_session_id", "A valid playback session is required."); }
  try {
    const sessions = new D1PlaybackSessionRepository(database);
    const session = await sessions.get(id, user.id);
    if (!session) return problem(404, "session_not_found", "That playback session was not found.");
    if (["stopped", "completed", "failed", "expired"].includes(session.state)) return problem(409, "session_ended", "That playback session has ended.");
    if (!session.plan.signature.startsWith("torbox-direct:")) return problem(409, "not_direct_delivery", "That session is not using direct TorBox delivery.");
    let source;
    try { source = await sourceRecord(database, session.sourceId, true); }
    catch (error) { if (error instanceof SourceStorageError) return problem(503, error.code, "Playback source storage is temporarily unavailable. Retry shortly."); throw error; }
    const identity = source?.provider === "torbox" ? /^(\d+):(\d+)$/.exec(source.provider_key) : null;
    if (!identity) return problem(409, "source_unavailable", "That TorBox source is unavailable.");
    const renewal = await claimDirectRenewal(user.id, id);
    if (renewal.state === "unavailable") return problem(409, "session_ended", "That playback session is unavailable.");
    if (renewal.state === "limited") return problem(429, "renewal_rate_limited", "Wait a few seconds before renewing playback again.", renewal.retryAfterSeconds);
    try {
      const direct = await getGuardedTorBoxSource(Number(identity[1]), Number(identity[2]), { refresh: true, consumer: id, providerStreaming: ["hls-ts", "hls-fmp4"].includes(session.plan.protocol), verifyProviderOutput: session.plan.providerOutputVerified === true });
      assertBrowserSafeTorBoxUrl(direct.url);
      return Response.json({ streamUrl: direct.url.toString(), refreshAfterSeconds: directLinkRefreshSeconds(direct.expiresAt) }, { headers: { "cache-control": "private, no-store" } });
    } catch (error) {
      if (error instanceof TorBoxClientError || error instanceof TorBoxStreamGuardError) return problem(error.status, error.code, error.message, error.retryAfter);
      return problem(502, "direct_url_failed", "Novi could not renew the TorBox playback link.");
    }
  } catch (error) { if (error instanceof PlaybackStorageError) return problem(503, error.code, "Playback storage is temporarily unavailable. Retry shortly."); return problem(502, "direct_url_failed", "Novi could not renew the TorBox playback link."); }
}

function problem(status: number, code: string, detail: string, retryAfter?: number) {
  return Response.json({ ...(retryAfter ? { retryAfterSeconds:retryAfter } : {}), type: `https://novi.local/problems/${code}`, title: "Playback link error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store", ...(retryAfter ? { "retry-after":String(retryAfter) } : {}) } });
}
