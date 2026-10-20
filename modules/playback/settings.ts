import type { HardwarePreference } from "./plan-types.ts";
import { readServerConfiguration } from "../settings/server-configuration.ts";

export const PLAYBACK_SETTINGS_KEY = "playback.architecture.settings";
export interface PlaybackArchitectureSettings { preferConservativeFormats: boolean; maximumBitRate: number; hardwareAcceleration: HardwarePreference; hdrToneMapping: boolean; adaptiveHls: boolean; maximumTranscodes: number; cacheHours: number }
export const DEFAULT_PLAYBACK_SETTINGS: PlaybackArchitectureSettings = { preferConservativeFormats: true, maximumBitRate: 20_000_000, hardwareAcceleration: "auto", hdrToneMapping: true, adaptiveHls: true, maximumTranscodes: 2, cacheHours: 6 };
const HARDWARE = new Set<HardwarePreference>(["auto", "software", "nvenc", "qsv", "vaapi", "videotoolbox", "amf"]);

export function normalizePlaybackSettings(value: unknown): PlaybackArchitectureSettings {
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const hardware = String(input.hardwareAcceleration ?? DEFAULT_PLAYBACK_SETTINGS.hardwareAcceleration) as HardwarePreference;
  return { preferConservativeFormats: input.preferConservativeFormats !== false, maximumBitRate: clamp(input.maximumBitRate, 128_000, 500_000_000, DEFAULT_PLAYBACK_SETTINGS.maximumBitRate), hardwareAcceleration: HARDWARE.has(hardware) ? hardware : DEFAULT_PLAYBACK_SETTINGS.hardwareAcceleration, hdrToneMapping: input.hdrToneMapping !== false, adaptiveHls: input.adaptiveHls !== false, maximumTranscodes: clamp(input.maximumTranscodes, 1, 16, DEFAULT_PLAYBACK_SETTINGS.maximumTranscodes), cacheHours: clamp(input.cacheHours, 1, 168, DEFAULT_PLAYBACK_SETTINGS.cacheHours) };
}

export async function loadPlaybackSettings(database?: D1Database): Promise<PlaybackArchitectureSettings> {
  const [row] = await readServerConfiguration(database, [PLAYBACK_SETTINGS_KEY]);
  try { return normalizePlaybackSettings(JSON.parse(row?.value ?? "{}")); } catch { return DEFAULT_PLAYBACK_SETTINGS; }
}
function clamp(value: unknown, min: number, max: number, fallback: number) { const number = Number(value); return Number.isFinite(number) ? Math.max(min, Math.min(max, Math.round(number))) : fallback; }
