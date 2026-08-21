import { TorBoxClient, TorBoxClientError } from "@/modules/torbox/client";

export async function GET(request: Request, context: { params: Promise<{ torrentId: string; fileId: string }> }) {
  const { torrentId, fileId } = await context.params;
  const torrent = Number(torrentId);
  const file = Number(fileId);
  if (!Number.isSafeInteger(torrent) || torrent <= 0 || !Number.isSafeInteger(file) || file < 0) return problem(400, "invalid_torbox_file", "Invalid TorBox stream selection.");
  try {
    const source = await new TorBoxClient().getStreamSource(torrent, file);
    const range = request.headers.get("range");
    const upstream = await fetch(source.url, {
      headers: { ...(range ? { range } : {}), "user-agent": "Novi/0.7" },
      redirect: "manual",
    });
    if (upstream.status >= 300 && upstream.status < 400) return problem(502, "torbox_stream_redirect_blocked", "TorBox returned an unexpected stream redirect.");
    if (upstream.status === 429) return problem(503, "torbox_stream_rate_limited", "TorBox is temporarily limiting playback. Wait a moment, then retry.", upstream.headers.get("retry-after"));
    if (!upstream.ok && upstream.status !== 206) return problem(502, "torbox_stream_unavailable", "The TorBox stream is currently unavailable.");
    const upstreamType = upstream.headers.get("content-type");
    const contentType = !upstreamType || upstreamType === "application/octet-stream" ? source.mediaType || upstreamType || "application/octet-stream" : upstreamType;
    const headers = new Headers({ "cache-control": "private, no-store", "accept-ranges": upstream.headers.get("accept-ranges") || "bytes", "content-type": contentType, "x-content-type-options": "nosniff" });
    for (const name of ["content-length", "content-range", "etag", "last-modified"]) { const value = upstream.headers.get(name); if (value) headers.set(name, value); }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (error) {
    if (error instanceof TorBoxClientError) return problem(error.status, error.code, error.message);
    return problem(502, "torbox_stream_unavailable", "The TorBox stream is currently unavailable.");
  }
}

function problem(status: number, code: string, detail: string, retryAfter?: string | null) {
  return Response.json({ type: `https://novi.local/problems/${code}`, title: "TorBox streaming error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store", ...(retryAfter ? { "retry-after": retryAfter } : {}) } });
}
