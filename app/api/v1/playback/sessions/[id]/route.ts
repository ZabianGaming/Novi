import { getNoviUser } from "@/modules/accounts/supabase-server";
import { D1PlaybackSessionRepository, InvalidSessionTransitionError } from "@/modules/playback/session-repository";
import { getRuntimeBindings } from "@/modules/runtime";

export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to update playback."); const database = getRuntimeBindings().DB; if (!database) return problem(503, "playback_storage_unavailable", "Playback storage is unavailable.");
  let input: { sequence?: number; positionSeconds?: number; paused?: boolean }; try { input = await request.json(); } catch { return problem(400, "invalid_heartbeat", "A JSON playback heartbeat is required."); }
  if (!Number.isSafeInteger(input.sequence) || input.sequence! < 1 || typeof input.positionSeconds !== "number" || input.positionSeconds < 0 || typeof input.paused !== "boolean") return problem(400, "invalid_heartbeat", "Sequence, position, and paused state are required.");
  try { const session = await new D1PlaybackSessionRepository(database).heartbeat((await context.params).id, user.id, { sequence: input.sequence!, positionSeconds: input.positionSeconds, paused: input.paused }); return session ? Response.json({ session }, { headers: { "cache-control": "private, no-store" } }) : problem(404, "session_not_found", "That playback session was not found."); }
  catch (error) { return error instanceof InvalidSessionTransitionError ? problem(409, "invalid_session_transition", error.message) : problem(400, "invalid_session", "The playback session is invalid."); }
}
export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to stop playback."); const database = getRuntimeBindings().DB; if (!database) return problem(503, "playback_storage_unavailable", "Playback storage is unavailable.");
  try { const session = await new D1PlaybackSessionRepository(database).transition((await context.params).id, user.id, "stopped"); return session ? new Response(null, { status: 204, headers: { "cache-control": "private, no-store" } }) : problem(404, "session_not_found", "That playback session was not found."); }
  catch (error) { return error instanceof InvalidSessionTransitionError ? problem(409, "invalid_session_transition", error.message) : problem(400, "invalid_session", "The playback session is invalid."); }
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback session error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
