import { getNoviUser } from "@/modules/accounts/supabase-server";
import { itemId } from "@/modules/domain/ids";
import { getDevice } from "@/modules/devices/registration";
import { D1LibraryItemRepository } from "@/modules/media-items/repository";
import { D1MediaSourceRepository } from "@/modules/media-sources/repository";
import { planPlayback, PlaybackPlanningError } from "@/modules/playback/planner";
import { D1PlaybackSessionRepository } from "@/modules/playback/session-repository";
import { issuePlaybackToken } from "@/modules/playback/tokens";
import { loadPlaybackSettings } from "@/modules/playback/settings";
import { getRuntimeBindings } from "@/modules/runtime";

interface RequestBody { deviceId?: string; startPositionSeconds?: number; sourceId?: string | null; audioStreamIndex?: number | null; subtitleStreamIndex?: number | null | "off"; quality?: "auto" | "original" | number; allowDirectPlay?: boolean; allowRemux?: boolean; allowTranscoding?: boolean }

export async function POST(request: Request, context: { params: Promise<{ itemId: string }> }) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to start playback.");
  const database = getRuntimeBindings().DB; if (!database) return problem(503, "playback_storage_unavailable", "Playback storage is unavailable.");
  let canonicalId: string; try { canonicalId = itemId((await context.params).itemId); } catch { return problem(400, "invalid_item_id", "A valid item ID is required."); }
  let input: RequestBody; try { input = await request.json() as RequestBody; } catch { return problem(400, "invalid_playback_request", "A JSON playback request is required."); }
  if (!input.deviceId) return problem(400, "device_required", "Register a playback device first.");
  const [item, device, sources] = await Promise.all([new D1LibraryItemRepository(database).get(itemId(canonicalId)), getDevice(database, user.id, input.deviceId), new D1MediaSourceRepository(database).listForItem(itemId(canonicalId), true)]);
  if (!item) return problem(404, "item_not_found", "That library item is unavailable.");
  if (!device) return problem(403, "device_not_registered", "Register this playback device first.");
  const source = input.sourceId ? sources.find((candidate) => candidate.id === input.sourceId) : sources[0];
  if (!source) return problem(409, "source_unavailable", "No available source can play this item.");
  try {
    const settings = await loadPlaybackSettings(database);
    const plan = await planPlayback(source, device.profile, input, { maxBitRate: settings.maximumBitRate, hardwarePreference: settings.hardwareAcceleration }); const playSessionId = `session_${crypto.randomUUID().replaceAll("-", "")}`;
    const sessions = new D1PlaybackSessionRepository(database);
    const session = await sessions.create({ id: playSessionId, userId: user.id, deviceId: device.id, itemId: canonicalId, sourceId: source.id, plan, positionSeconds: input.startPositionSeconds ?? 0 });
    if (!session) throw new Error("Playback session could not be created.");
    await sessions.transition(playSessionId, user.id, "opening");
    await sessions.transition(playSessionId, user.id, "ready");
    const token = await issuePlaybackToken(playSessionId, user.id); const query = `?token=${encodeURIComponent(token)}`;
    return Response.json({ playSessionId, expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(), selectedSourceId: source.id, method: plan.method, streamUrl: plan.method === "direct-play" ? `/api/v1/playback/sessions/${playSessionId}/stream${query}` : null, masterPlaylistUrl: plan.method === "direct-play" ? null : `/api/v1/playback/sessions/${playSessionId}/master.m3u8${query}`, audioStreams: source.streams.filter((stream) => stream.type === "audio"), subtitleStreams: source.streams.filter((stream) => stream.type === "subtitle"), selectedAudioStreamIndex: plan.selectedAudioStream, selectedSubtitleStreamIndex: plan.selectedSubtitleStream, reasons: plan.reasons, qualityOptions: ["auto", "original", 1080, 720, 480] }, { status: 201, headers: { "cache-control": "private, no-store" } });
  } catch (error) { return error instanceof PlaybackPlanningError ? problem(409, "playback_not_supported", error.message, { reasons: error.reasons }) : problem(500, "playback_session_failed", "Novi could not create the playback session."); }
}
function problem(status: number, code: string, detail: string, extra: Record<string, unknown> = {}) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback error", status, detail, ...extra }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
