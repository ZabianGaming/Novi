import { connection, result } from "./collections.ts";

/**
 * Where each person stopped in each My Content video, in Supabase. Kept apart from
 * catalog progress (which is keyed by TVDB title) and never shown in Continue watching.
 * Errors surface as CollectionStorageError (missingTable when the migration has not run).
 */
const TABLE = "novi_custom_watch_progress";
/** Matches catalog titles: 90% through counts as watched. */
const COMPLETE_AT = 0.9;
/** Opening a video for a few seconds does not overwrite where you were. */
const MIN_POSITION = 5;

export interface MyContentProgress { positionSeconds: number; durationSeconds: number; completed: boolean; updatedAt: string }
export interface ProgressInput { id: string; positionSeconds: number; durationSeconds: number; ended: boolean }

export class ProgressInputError extends Error { constructor(message: string) { super(message); this.name = "ProgressInputError"; } }

const ITEM_ID = /^web:([1-9]\d{0,14}):(\d{1,15})$/;
const MAX_SECONDS = 864000;

export function parseProgressInput(value: unknown): ProgressInput {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!input || typeof input.id !== "string" || !ITEM_ID.test(input.id)) throw new ProgressInputError("Name the My Content video.");
  const position = input.positionSeconds, duration = input.durationSeconds;
  if (typeof position !== "number" || !Number.isFinite(position) || position < 0 || position > MAX_SECONDS) throw new ProgressInputError("Send a valid position.");
  if (typeof duration !== "number" || !Number.isFinite(duration) || duration < 1 || duration > MAX_SECONDS) throw new ProgressInputError("Send a valid duration.");
  return { id: input.id, positionSeconds: Math.min(position, duration), durationSeconds: duration, ended: input.ended === true };
}

/** Where to start: the saved place, or the beginning for unwatched or finished videos. */
export function resumePosition(progress: Pick<MyContentProgress, "positionSeconds" | "completed"> | null | undefined): number {
  return progress && !progress.completed && progress.positionSeconds >= MIN_POSITION ? progress.positionSeconds : 0;
}

/** "web:12:0" to the stored key "12:0". */
export function progressKey(id: string) { const match = ITEM_ID.exec(id); return match ? `${match[1]}:${match[2]}` : null; }

/** Every saved position for this person, keyed by item ID ("web:12:0"). */
export async function listMyContentProgress(userId: string): Promise<Record<string, MyContentProgress>> {
  const { client, serverId } = connection();
  const rows = await result(() => client.from(TABLE).select("video_key, position_seconds, duration_seconds, completed, updated_at").eq("server_id", serverId).eq("user_id", userId).limit(5000)) as Array<{ video_key: string; position_seconds: number; duration_seconds: number; completed: boolean; updated_at: string }> | null;
  const progress: Record<string, MyContentProgress> = {};
  for (const row of rows ?? []) progress[`web:${row.video_key}`] = { positionSeconds: row.position_seconds, durationSeconds: row.duration_seconds, completed: row.completed, updatedAt: row.updated_at };
  return progress;
}

/**
 * Saves where this person is. Finishing (or passing 90%) marks the video watched;
 * starting it again and saving a position before 90% marks it unwatched.
 * Returns null when the position is too early to be worth keeping.
 */
export async function saveMyContentProgress(userId: string, input: ProgressInput): Promise<MyContentProgress | null> {
  const key = progressKey(input.id);
  if (!key) throw new ProgressInputError("Name the My Content video.");
  const completed = input.ended || input.positionSeconds / input.durationSeconds >= COMPLETE_AT;
  if (!completed && input.positionSeconds < MIN_POSITION) return null;
  const record = { positionSeconds: Math.floor(input.positionSeconds), durationSeconds: Math.max(1, Math.round(input.durationSeconds)), completed, updatedAt: new Date().toISOString() };
  const { client, serverId } = connection();
  await result(() => client.from(TABLE).upsert({
    server_id: serverId, user_id: userId, video_key: key, position_seconds: record.positionSeconds,
    duration_seconds: record.durationSeconds, completed, updated_at: record.updatedAt,
  }, { onConflict: "server_id,user_id,video_key" }));
  return record;
}
