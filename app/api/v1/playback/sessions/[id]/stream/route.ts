import { authorizedDelivery, directResponse } from "@/modules/playback/delivery";
import { getRuntimeBindings } from "@/modules/runtime";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const database = getRuntimeBindings().DB; if (!database) return problem(503, "playback_storage_unavailable", "Playback storage is unavailable.");
  try { const delivery = await authorizedDelivery(database, request, (await context.params).id); if (!delivery) return problem(401, "invalid_playback_token", "The playback token is invalid or expired."); return directResponse(database, request, delivery.source); }
  catch { return problem(502, "playback_source_unavailable", "The selected playback source is unavailable."); }
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback delivery error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
