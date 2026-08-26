import { authorizedDelivery } from "@/modules/playback/delivery";
import { getRuntimeBindings } from "@/modules/runtime";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const database = getRuntimeBindings().DB; if (!database) return problem(503, "playback_storage_unavailable", "Playback storage is unavailable."); const id = (await context.params).id;
  const delivery = await authorizedDelivery(database, request, id); if (!delivery) return problem(401, "invalid_playback_token", "The playback token is invalid or expired.");
  const token = new URL(request.url).searchParams.get("token") || ""; const playlist = `#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-INDEPENDENT-SEGMENTS\n#EXT-X-STREAM-INF:BANDWIDTH=${delivery.session.plan.maxBitRate},CODECS="avc1.640028,mp4a.40.2"\nhls/source/index.m3u8?token=${encodeURIComponent(token)}\n`;
  return new Response(playlist, { headers: { "content-type": "application/vnd.apple.mpegurl", "cache-control": "private, no-store" } });
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback delivery error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
