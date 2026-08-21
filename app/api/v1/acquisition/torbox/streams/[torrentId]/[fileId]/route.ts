import { TorBoxClientError } from "@/modules/torbox/client";
import { serveTorBoxStream, TorBoxStreamGatewayError } from "@/modules/torbox/stream-gateway";

export async function GET(request: Request, context: { params: Promise<{ torrentId: string; fileId: string }> }) {
  const { torrentId, fileId } = await context.params;
  const torrent = Number(torrentId);
  const file = Number(fileId);
  if (!Number.isSafeInteger(torrent) || torrent <= 0 || !Number.isSafeInteger(file) || file < 0) return problem(400, "invalid_torbox_file", "Invalid TorBox stream selection.");
  try {
    return await serveTorBoxStream(request, torrent, file);
  } catch (error) {
    if (error instanceof TorBoxStreamGatewayError) return problem(error.status, error.code, error.message, error.retryAfter);
    if (error instanceof TorBoxClientError) return problem(error.status, error.code, error.message);
    return problem(502, "torbox_stream_unavailable", "The TorBox stream is currently unavailable.");
  }
}

function problem(status: number, code: string, detail: string, retryAfter?: string | null) {
  return Response.json({ type: `https://novi.local/problems/${code}`, title: "TorBox streaming error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store", ...(retryAfter ? { "retry-after": retryAfter } : {}) } });
}
