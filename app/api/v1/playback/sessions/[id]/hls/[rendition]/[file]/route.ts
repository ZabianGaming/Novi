import { authorizedDelivery, hlsArtifact } from "@/modules/playback/delivery";
import { getRuntimeBindings } from "@/modules/runtime";

export async function GET(request: Request, context: { params: Promise<{ id: string; rendition: string; file: string }> }) {
  const database = getRuntimeBindings().DB; if (!database) return problem(503, "playback_storage_unavailable", "Playback storage is unavailable."); const { id, rendition, file } = await context.params;
  if (rendition !== "source" || !/^(?:index\.m3u8|segment-\d{5}\.ts)$/.test(file)) return problem(404, "artifact_not_found", "That playback artifact does not exist.");
  try { const delivery = await authorizedDelivery(database, request, id); if (!delivery) return problem(401, "invalid_playback_token", "The playback token is invalid or expired."); return hlsArtifact(database, delivery.source, file); }
  catch { return problem(502, "playback_artifact_unavailable", "The playback artifact is unavailable."); }
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback delivery error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
