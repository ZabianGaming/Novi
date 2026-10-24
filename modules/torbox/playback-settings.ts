import { deploymentMode } from "../deployment/profile.ts";
import { readServerConfiguration } from "../settings/server-configuration.ts";

export const TORBOX_PLAYBACK_SETTINGS_KEY = "torbox.playback.directStreamingEnabled";

export interface TorBoxPlaybackSettings { directStreamingEnabled: boolean }

/** Existing installations retain direct delivery until an administrator disables it. */
export async function loadTorBoxPlaybackSettings(database?: D1Database): Promise<TorBoxPlaybackSettings> {
  const [row] = await readServerConfiguration(database, [TORBOX_PLAYBACK_SETTINGS_KEY]);
  return { directStreamingEnabled: deploymentMode() === "cloud" || row?.value !== "false" };
}
