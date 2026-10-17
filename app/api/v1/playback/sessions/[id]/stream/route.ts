import { SourceStorageError } from "@/modules/media-sources/cloud-store";
import { PlaybackStorageError } from "@/modules/playback/cloud-session-store";
import { authorizedDelivery, directResponse } from "@/modules/playback/delivery";
import { D1PlaybackSessionRepository } from "@/modules/playback/session-repository";
import { getRuntimeBindings } from "@/modules/runtime";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const database = getRuntimeBindings().DB; if (!database) return problem(503, "playback_storage_unavailable", "Playback storage is unavailable.");
  try { const id = (await context.params).id; const delivery = await authorizedDelivery(database, request, id); if (!delivery) return problem(401, "invalid_playback_token", "The playback token is invalid or expired."); const response = await directResponse(database, request, delivery.source); if (response.ok && delivery.session.state === "opening") await new D1PlaybackSessionRepository(database).transition(id, delivery.payload.userId, "ready"); return response; }
  catch (error) { if (error instanceof PlaybackStorageError || error instanceof SourceStorageError) return problem(503, error.code, "Playback storage is temporarily unavailable. Retry shortly."); return problem(502, "playback_source_unavailable", "The selected playback source is unavailable."); }
}
export const HEAD = GET;
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback delivery error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
