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
    if (!upstream.ok && upstream.status !== 206) return problem(502, "torbox_stream_unavailable", "The TorBox stream is currently unavailable.");
    const headers = new Headers({ "cache-control": "private, no-store", "accept-ranges": upstream.headers.get("accept-ranges") || "bytes", "content-type": upstream.headers.get("content-type") || source.mediaType || "application/octet-stream", "x-content-type-options": "nosniff" });
    for (const name of ["content-length", "content-range", "etag", "last-modified"]) { const value = upstream.headers.get(name); if (value) headers.set(name, value); }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (error) {
    if (error instanceof TorBoxClientError) return problem(error.status, error.code, error.message);
    return problem(502, "torbox_stream_unavailable", "The TorBox stream is currently unavailable.");
  }
}

function problem(status: number, code: string, detail: string) {
  return Response.json({ type: `https://novi.local/problems/${code}`, title: "TorBox streaming error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store" } });
}
