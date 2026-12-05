import { ensureNoviSchema } from "../persistence.ts";
import type { PlaybackSession } from "./session-types.ts";

function projectionKey(id: string, userId: string) {
  return `cloud-runtime:${JSON.stringify([process.env.NOVI_SERVER_ID?.trim() || "local-worker", userId, id])}`;
}

/** Worker-only projection for SQLite transcode foreign keys; never session authority. */
export async function ensureLocalSessionIdentity(database: D1Database, session: PlaybackSession) {
  await ensureNoviSchema(database);
  await database.prepare(`INSERT INTO playback_sessions (id,user_id,device_id,item_id,source_id,plan_json,plan_signature,state,position_seconds,client_sequence,last_heartbeat_at,created_at,updated_at)
    VALUES (?,?,?,?,?,'{}',?,'opening',0,0,?,?,?) ON CONFLICT(id) DO NOTHING`)
    .bind(session.id, session.userId, session.deviceId, session.itemId, session.sourceId, projectionKey(session.id, session.userId), session.lastHeartbeatAt, session.createdAt, session.updatedAt).run();
  const identity = await database.prepare("SELECT plan_signature AS signature FROM playback_sessions WHERE id=?").bind(session.id).first<{ signature: string }>();
  if (identity?.signature !== projectionKey(session.id, session.userId)) throw new Error("Worker session identity belongs to another playback authority.");
}

export async function getLocalSessionResources(database: D1Database, id: string, userId: string) {
  await ensureNoviSchema(database);
  return database.prepare("SELECT source_handle_id AS sourceHandleId, transcode_job_id AS transcodeJobId FROM playback_sessions WHERE id=? AND plan_signature=?")
    .bind(id, projectionKey(id, userId)).first<{ sourceHandleId: string | null; transcodeJobId: string | null }>();
}

export async function attachLocalSessionResources(database: D1Database, session: PlaybackSession, input: { sourceHandleId: string; transcodeJobId: string }) {
  await ensureLocalSessionIdentity(database, session);
  await database.prepare("UPDATE playback_sessions SET source_handle_id=?,transcode_job_id=?,updated_at=? WHERE id=? AND plan_signature=?")
    .bind(input.sourceHandleId, input.transcodeJobId, new Date().toISOString(), session.id, projectionKey(session.id, session.userId)).run();
}
