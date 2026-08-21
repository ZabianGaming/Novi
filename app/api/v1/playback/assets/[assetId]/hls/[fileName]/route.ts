import { LocalLibraryClient, LocalLibraryError } from "@/modules/library/client";
import { hlsArtifactResponse } from "@/modules/playback/hls-response";

export async function GET(_request: Request, context: { params: Promise<{ assetId: string; fileName: string }> }) {
  const { assetId, fileName } = await context.params;
  if (!/^[a-f0-9-]{36}$/i.test(assetId) || !/^(?:index\.m3u8|segment-\d{5}\.ts)$/.test(fileName)) return problem(400, "invalid_playback_artifact", "The playback artifact is invalid.");
  try {
    const upstream = await new LocalLibraryClient().playback(assetId, fileName);
    return hlsArtifactResponse(upstream, fileName, "hls");
  } catch (error) { return error instanceof LocalLibraryError ? problem(error.status, error.code, error.message) : problem(502, "local_playback_unavailable", "The compatible local stream is unavailable."); }
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback delivery error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store", ...(status === 503 ? { "retry-after": "3" } : {}) } }); }
