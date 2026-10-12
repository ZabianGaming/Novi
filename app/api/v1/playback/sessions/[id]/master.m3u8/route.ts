import { authorizedDelivery } from "@/modules/playback/delivery";
import { getRuntimeBindings } from "@/modules/runtime";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const database = getRuntimeBindings().DB; if (!database) return problem(503, "playback_storage_unavailable", "Playback storage is unavailable."); const id = (await context.params).id;
  const delivery = await authorizedDelivery(database, request, id); if (!delivery) return problem(401, "invalid_playback_token", "The playback token is invalid or expired.");
  const token = new URL(request.url).searchParams.get("token") || ""; const renditions = delivery.session.plan.renditions?.length ? delivery.session.plan.renditions : [{ id: "source", width: 1920, height: 1080, bitRate: delivery.session.plan.maxBitRate }];
  const lines = ["#EXTM3U", "#EXT-X-VERSION:7", "#EXT-X-INDEPENDENT-SEGMENTS"];
  // Copied streams may be HEVC or non-AAC audio. Without exact codec profile
  // metadata, let the player inspect the media instead of claiming AVC/AAC.
  const codecs = delivery.session.plan.video.codec === "h264" && delivery.session.plan.audio.codec === "aac" ? ',CODECS="avc1.640028,mp4a.40.2"' : "";
  for (const rendition of renditions) lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${rendition.bitRate},AVERAGE-BANDWIDTH=${Math.round(rendition.bitRate * .9)},RESOLUTION=${rendition.width}x${rendition.height}${codecs}`, `hls/${rendition.id}/index.m3u8?token=${encodeURIComponent(token)}`);
  const playlist = `${lines.join("\n")}\n`;
  return new Response(playlist, { headers: { "content-type": "application/vnd.apple.mpegurl", "cache-control": "private, no-store" } });
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback delivery error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
