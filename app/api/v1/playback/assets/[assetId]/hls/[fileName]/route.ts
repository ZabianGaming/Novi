import { LocalLibraryClient, LocalLibraryError } from "@/modules/library/client";

export async function GET(_request: Request, context: { params: Promise<{ assetId: string; fileName: string }> }) {
  const { assetId, fileName } = await context.params;
  if (!/^[a-f0-9-]{36}$/i.test(assetId) || !/^(?:index\.m3u8|segment-\d{5}\.ts)$/.test(fileName)) return problem(400, "invalid_playback_artifact", "The playback artifact is invalid.");
  try {
    const upstream = await new LocalLibraryClient().playback(assetId, fileName);
    const headers = new Headers({ "content-type": upstream.headers.get("content-type") || (fileName.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "video/mp2t"), "cache-control": fileName.endsWith(".m3u8") ? "private, no-cache" : "private, max-age=86400", "x-content-type-options": "nosniff", "x-novi-delivery-mode": "hls" });
    const length = upstream.headers.get("content-length"); if (length) headers.set("content-length", length);
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (error) { return error instanceof LocalLibraryError ? problem(error.status, error.code, error.message) : problem(502, "local_playback_unavailable", "The compatible local stream is unavailable."); }
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback delivery error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store", ...(status === 503 ? { "retry-after": "3" } : {}) } }); }
