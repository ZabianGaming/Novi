import { cloudPlaybackEnabled, PlaybackStorageError } from "@/modules/playback/cloud-session-store";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { D1PlaybackSessionRepository, InvalidSessionTransitionError } from "@/modules/playback/session-repository";
import { getRuntimeBindings } from "@/modules/runtime";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to update playback."); const database = getRuntimeBindings().DB; if (!database && !cloudPlaybackEnabled()) return problem(503, "playback_storage_unavailable", "Playback storage is unavailable.");
  try { const session = await new D1PlaybackSessionRepository(database).transition((await context.params).id, user.id, "playing"); return session ? Response.json({ session }, { headers: { "cache-control": "private, no-store" } }) : problem(404, "session_not_found", "That playback session was not found."); }
  catch (error) { if (error instanceof PlaybackStorageError) return problem(503, error.code, "Playback storage is temporarily unavailable. Retry shortly."); return error instanceof InvalidSessionTransitionError ? problem(409, "invalid_session_transition", error.message) : problem(400, "invalid_session", "The playback session is invalid."); }
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback session error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
