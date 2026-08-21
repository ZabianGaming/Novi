import { TorBoxClientError } from "@/modules/torbox/client";
import { openGuardedTorBoxStream, TorBoxStreamGuardError } from "@/modules/torbox/stream-guard";

export async function GET(request: Request, context: { params: Promise<{ torrentId: string; fileId: string }> }) {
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
