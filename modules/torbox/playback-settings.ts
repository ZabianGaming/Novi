import { ensureNoviSchema } from "../persistence.ts";

export const TORBOX_PLAYBACK_SETTINGS_KEY = "torbox.playback.directStreamingEnabled";

export interface TorBoxPlaybackSettings { directStreamingEnabled: boolean }

/** Existing installations retain direct delivery until an administrator disables it. */
export async function loadTorBoxPlaybackSettings(database: D1Database): Promise<TorBoxPlaybackSettings> {
  await ensureNoviSchema(database);
  const row = await database.prepare("SELECT value FROM server_settings WHERE key = ?").bind(TORBOX_PLAYBACK_SETTINGS_KEY).first<{ value: string }>();
  return { directStreamingEnabled: row?.value !== "false" };
}
