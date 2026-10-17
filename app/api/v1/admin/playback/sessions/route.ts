import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { getRuntimeBindings } from "@/modules/runtime";
import { D1PlaybackSessionRepository } from "@/modules/playback/session-repository";
import { PlaybackStorageError } from "@/modules/playback/cloud-session-store";

export async function GET() {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to view playback sessions.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can view playback sessions.");
  const database = getRuntimeBindings().DB; if (!database) return problem(503, "playback_storage_unavailable", "Playback storage is unavailable.");
  try {
    const sessions = (await new D1PlaybackSessionRepository(database).listRecent(200)).map(({ id, deviceId, itemId, sourceId, state, positionSeconds, failureCode, lastHeartbeatAt, createdAt, updatedAt }) => ({ id, deviceId, itemId, sourceId, state, positionSeconds, failureCode, lastHeartbeatAt, createdAt, updatedAt }));
    return Response.json({ sessions }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) { if (error instanceof PlaybackStorageError) return problem(503, error.code, "Playback session storage is temporarily unavailable."); return problem(500, "session_list_failed", "Novi could not list playback sessions."); }
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback diagnostics error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
