import { SourceStorageError } from "@/modules/media-sources/cloud-store";
import { PlaybackStorageError } from "@/modules/playback/cloud-session-store";
import { authorizedDelivery, hlsArtifact, transcodeArtifact } from "@/modules/playback/delivery";
import { D1PlaybackSessionRepository } from "@/modules/playback/session-repository";
import { getRuntimeBindings } from "@/modules/runtime";
import { authenticatedSessionHlsResponse } from "@/modules/playback/hls-response";
import { recordArtifactDiagnostic } from "@/modules/playback/artifact-diagnostics";

export async function GET(request: Request, context: { params: Promise<{ id: string; rendition: string; file: string }> }) {
  const database = getRuntimeBindings().DB; if (!database) return problem(503, "playback_storage_unavailable", "Playback storage is unavailable."); const { id, rendition, file } = await context.params;
  const started = performance.now(); let delivery: Awaited<ReturnType<typeof authorizedDelivery>> = null;
  try {
    delivery = await authorizedDelivery(database, request, id);
    if (!delivery) return problem(401, "invalid_playback_token", "The playback token is invalid or expired.");
    const allowedRenditions = delivery.session.plan.renditions?.length ? delivery.session.plan.renditions.map((entry) => entry.id) : ["source"];
    if (!allowedRenditions.includes(rendition)) return problem(404, "artifact_not_found", "That playback rendition does not exist.");
    const valid = delivery.session.transcodeJobId ? /^[A-Za-z0-9._-]{1,128}$/.test(file) : /^(?:index\.m3u8|segment-\d{5}\.ts)$/.test(file);
    if (!valid) return problem(404, "artifact_not_found", "That playback artifact does not exist.");
    const workerArtifact = (delivery.session.plan.renditions?.length ?? 0) > 1 ? `${rendition}/${file}` : file;
    const response = delivery.session.transcodeJobId ? await transcodeArtifact(delivery.session.plan.signature, workerArtifact) : await hlsArtifact(database, delivery.source, file);
    if (response.ok && file === "index.m3u8" && delivery.session.state === "opening") await new D1PlaybackSessionRepository(database).transition(id, delivery.payload.userId, "ready");
    const length = Number(response.headers.get("content-length"));
    await recordArtifactDiagnostic(database, delivery.session, file, response.status, performance.now() - started, Number.isFinite(length) && length > 0 ? length : null);
    return file.endsWith(".m3u8") ? authenticatedSessionHlsResponse(response, new URL(request.url).searchParams.get("token") || "") : response;
  } catch (error) {
    if (error instanceof PlaybackStorageError || error instanceof SourceStorageError) return problem(503, error.code, "Playback storage is temporarily unavailable. Retry shortly.");
    if (delivery) await recordArtifactDiagnostic(database, delivery.session, file, 502, performance.now() - started);
    return problem(502, "playback_artifact_unavailable", "The playback artifact is unavailable.");
  }
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback delivery error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
