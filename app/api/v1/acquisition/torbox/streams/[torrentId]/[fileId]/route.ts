import { deploymentMode } from "@/modules/deployment/profile";
import { unsupportedCloudResponse } from "@/modules/deployment/capabilities";
import { cloudConfigurationEnabled } from "@/modules/settings/server-configuration";
import { TorBoxClientError, assertBrowserSafeTorBoxUrl } from "@/modules/torbox/client";
import { getGuardedTorBoxSource, openGuardedTorBoxStream, TorBoxStreamGuardError } from "@/modules/torbox/stream-guard";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { getRuntimeBindings } from "@/modules/runtime";
import { loadTorBoxPlaybackSettings } from "@/modules/torbox/playback-settings";

/** Resolve the administrator's raw-file preview without implicitly starting a proxy. */
export async function POST(_request: Request, context: { params: Promise<{ torrentId: string; fileId: string }> }) {
  if (!await getNoviUser()) return problem(401,"authentication_required","Sign in to play this file.");
  const {torrentId,fileId} = await context.params;
  const torrent=Number(torrentId),file=Number(fileId);
  if (!Number.isSafeInteger(torrent) || torrent <= 0 || !Number.isSafeInteger(file) || file < 0) return problem(400,"invalid_torbox_file","Invalid TorBox stream selection.");
  const database=getRuntimeBindings().DB;
  if (!database && !cloudConfigurationEnabled()) return problem(503,"settings_storage_unavailable","Playback settings are unavailable.");
  try {
    const {directStreamingEnabled}=await loadTorBoxPlaybackSettings(database);
    if (!directStreamingEnabled) return Response.json({delivery:"novi",streamUrl:`/api/v1/acquisition/torbox/streams/${torrent}/${file}`},{headers:{"cache-control":"private, no-store"}});
    const source=await getGuardedTorBoxSource(torrent,file);
    assertBrowserSafeTorBoxUrl(source.url);
    return Response.json({delivery:"torbox-direct",streamUrl:source.url.toString()},{headers:{"cache-control":"private, no-store"}});
  } catch (error) {
    if (error instanceof TorBoxStreamGuardError || error instanceof TorBoxClientError) return problem(error.status,error.code,error.message,error.retryAfter);
    return problem(502,"torbox_stream_unavailable","The TorBox stream is currently unavailable.");
  }
}

export async function GET(request: Request, context: { params: Promise<{ torrentId: string; fileId: string }> }) {
  if (deploymentMode() === "cloud") return unsupportedCloudResponse();
  const { torrentId, fileId } = await context.params;
  const torrent = Number(torrentId);
  const file = Number(fileId);
  if (!Number.isSafeInteger(torrent) || torrent <= 0 || !Number.isSafeInteger(file) || file < 0) return problem(400, "invalid_torbox_file", "Invalid TorBox stream selection.");
  try {
    const { upstream, source } = await openGuardedTorBoxStream(torrent, file, request.headers.get("range"));
    const upstreamType = upstream.headers.get("content-type");
    const contentType = !upstreamType || upstreamType === "application/octet-stream" ? source.mediaType || upstreamType || "application/octet-stream" : upstreamType;
    const headers = new Headers({ "cache-control": "private, no-store", "accept-ranges": upstream.headers.get("accept-ranges") || "bytes", "content-type": contentType, "x-content-type-options": "nosniff", "x-novi-stream-guard": "active" });
    for (const name of ["content-length", "content-range", "etag", "last-modified"]) { const value = upstream.headers.get(name); if (value) headers.set(name, value); }
    if (!headers.has("content-length")) { const match = headers.get("content-range")?.match(/^bytes (\d+)-(\d+)\/\d+$/); if (match) headers.set("content-length", String(Number(match[2]) - Number(match[1]) + 1)); }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (error) {
    if (error instanceof TorBoxStreamGuardError) return problem(error.status, error.code, error.message, error.retryAfter);
    if (error instanceof TorBoxClientError) return problem(error.status, error.code, error.message);
    return problem(502, "torbox_stream_unavailable", "The TorBox stream is currently unavailable.");
  }
}

function problem(status: number, code: string, detail: string, retryAfter?: number) {
  return Response.json({ type: `https://novi.local/problems/${code}`, title: "TorBox streaming error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store", ...(retryAfter ? { "retry-after": String(retryAfter) } : {}) } });
}
