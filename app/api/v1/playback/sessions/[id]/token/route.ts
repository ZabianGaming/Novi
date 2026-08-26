import { getNoviUser } from "@/modules/accounts/supabase-server";
import { D1PlaybackSessionRepository } from "@/modules/playback/session-repository";
import { issuePlaybackToken } from "@/modules/playback/tokens";
import { getRuntimeBindings } from "@/modules/runtime";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to renew playback.");
  const database = getRuntimeBindings().DB; if (!database) return problem(503, "playback_storage_unavailable", "Playback storage is unavailable.");
  const id = (await context.params).id; const session = await new D1PlaybackSessionRepository(database).get(id, user.id);
  if (!session) return problem(404, "session_not_found", "That playback session was not found.");
  if (["stopped", "completed", "failed", "expired"].includes(session.state)) return problem(409, "session_ended", "That playback session has ended.");
  const ttlSeconds = 4 * 60 * 60; const token = await issuePlaybackToken(id, user.id, ttlSeconds, { deviceId: session.deviceId });
  return Response.json({ token, expiresAt: new Date(Date.now() + ttlSeconds * 1_000).toISOString() }, { headers: { "cache-control": "private, no-store" } });
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback token error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
