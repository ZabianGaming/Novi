import { catalogConnection } from "../media-items/cloud-catalog.ts";
import { cloudSourcesEnabled } from "../media-sources/cloud-store.ts";
import { deviceId, itemId, sessionId, sourceId } from "../domain/ids.ts";
import type { PlaybackSession, PlaybackSessionState } from "./session-types.ts";
import type { PlaybackPlan } from "./plan-types.ts";

export class PlaybackStorageError extends Error {
  readonly status = 503;
  readonly code = "playback_storage_unavailable";
  constructor() { super("Supabase playback storage is unavailable. Check the playback migration and deployment credentials."); }
}

export function cloudPlaybackEnabled() {
  try {
    const mode = process.env.NOVI_PLAYBACK_STORE || "local";
    if (mode !== "local" && mode !== "supabase") throw new PlaybackStorageError();
    if (mode === "supabase" && !cloudSourcesEnabled()) throw new PlaybackStorageError();
    return mode === "supabase";
  } catch { throw new PlaybackStorageError(); }
}

/** Never fall back to local authority after a cloud failure. */
export async function playbackResult<T>(operation: () => PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  try { const result = await operation(); if (result.error) throw result.error; return result.data; }
  catch { throw new PlaybackStorageError(); }
}
export async function playbackRpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  try {
    const { client, serverId } = catalogConnection();
    return await playbackResult(() => client.rpc(name, { ...args, p_server_id: serverId })) as T;
  } catch { throw new PlaybackStorageError(); }
}

export interface CloudSessionRow {
  id: string; user_id: string; device_id: string; item_id: string; source_id: string; plan_json: PlaybackPlan;
  token_revision: number; state: PlaybackSessionState; position_seconds: number; client_sequence: number; failure_code: string | null;
  last_heartbeat_at: string; created_at: string; updated_at: string; ended_at: string | null;
  next_intro_retry_at?: string | null;
}
export function mapCloudSession(row: CloudSessionRow): PlaybackSession {
  return { id: sessionId(row.id), userId: row.user_id, deviceId: deviceId(row.device_id), itemId: itemId(row.item_id), sourceId: sourceId(row.source_id),
    plan: row.plan_json, sourceHandleId: null, transcodeJobId: null, tokenRevision: Number(row.token_revision), state: row.state,
    positionSeconds: row.position_seconds, clientSequence: Number(row.client_sequence), failureCode: row.failure_code,
    lastHeartbeatAt: new Date(row.last_heartbeat_at).toISOString(), createdAt: new Date(row.created_at).toISOString(), updatedAt: new Date(row.updated_at).toISOString(), endedAt: row.ended_at ? new Date(row.ended_at).toISOString() : null };
}
