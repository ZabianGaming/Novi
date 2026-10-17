import { SourceStorageError } from "@/modules/media-sources/cloud-store";
import { PlaybackStorageError } from "@/modules/playback/cloud-session-store";
import { hevcCodecFromInit } from "@/modules/playback/hls-codecs";
import { transcodeArtifact } from "@/modules/playback/delivery";
import { authorizedDelivery } from "@/modules/playback/delivery";
import { getRuntimeBindings } from "@/modules/runtime";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const database = getRuntimeBindings().DB; if (!database) return problem(503, "playback_storage_unavailable", "Playback storage is unavailable."); const id = (await context.params).id;
  try {
    const delivery = await authorizedDelivery(database, request, id); if (!delivery) return problem(401, "invalid_playback_token", "The playback token is invalid or expired.");
    const token = new URL(request.url).searchParams.get("token") || ""; const renditions = delivery.session.plan.renditions?.length ? delivery.session.plan.renditions : [{ id: "source", width: 0, height: 0, bitRate: delivery.session.plan.maxBitRate }];
    const lines = ["#EXTM3U", "#EXT-X-VERSION:7", "#EXT-X-INDEPENDENT-SEGMENTS"];
    // Copied streams may be HEVC or non-AAC audio. Without exact codec profile
    // metadata, let the player inspect the media instead of claiming AVC/AAC.
    let codecs = delivery.session.plan.video.codec === "h264" && delivery.session.plan.audio.codec === "aac" ? ',CODECS="avc1.640028,mp4a.40.2"' : "";
    if (delivery.session.transcodeJobId && delivery.session.plan.video.codec === "hevc" && delivery.session.plan.audio.codec === "aac") {
      try {
        const playlist = await transcodeArtifact(delivery.session.plan.signature, "index.m3u8");
        await playlist.body?.cancel();
        if (!playlist.ok) return problem(503, "playback_preparing", "The stream is still preparing.");
        const init = await transcodeArtifact(delivery.session.plan.signature, "init.mp4");
        if (!init.ok) return problem(503, "playback_preparing", "The stream is still preparing.");
        const codec = hevcCodecFromInit(new Uint8Array(await init.arrayBuffer()));
        if (codec) codecs = `,CODECS="${codec},mp4a.40.2"`;
      } catch { return problem(503, "playback_preparing", "The stream is still preparing."); }
    }
    for (const rendition of renditions) lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${rendition.bitRate},AVERAGE-BANDWIDTH=${Math.round(rendition.bitRate * .9)}${rendition.width && rendition.height ? `,RESOLUTION=${rendition.width}x${rendition.height}` : ""}${codecs}`, `hls/${rendition.id}/index.m3u8?token=${encodeURIComponent(token)}`);
    const playlist = `${lines.join("\n")}\n`;
    return new Response(playlist, { headers: { "content-type": "application/vnd.apple.mpegurl", "cache-control": "private, no-store" } });
  } catch (error) { if (error instanceof PlaybackStorageError || error instanceof SourceStorageError) return problem(503, error.code, "Playback storage is temporarily unavailable. Retry shortly."); return problem(502, "playback_session_unavailable", "The playback session is unavailable."); }
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback delivery error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
