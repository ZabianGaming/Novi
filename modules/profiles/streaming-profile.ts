import { dynamicRangeFit, HDR_PREFERENCES, type HdrContext, type HdrPreference, type DynamicRange } from "./dynamic-range.ts";
export const STREAMING_PRESETS = [
  { id: "720p", name: "720p · Compact", resolution: 720, gbPerHour: 0.6 },
  { id: "1080p", name: "1080p · Streaming", resolution: 1080, gbPerHour: 1 },
  { id: "2160p", name: "4K · High quality", resolution: 2160, gbPerHour: 4 },
] as const;
export interface StreamingProfile { preset: "720p" | "1080p" | "2160p"; gbPerHour: number; hdrPreference?: HdrPreference; }
export const DEFAULT_STREAMING_PROFILE: StreamingProfile = { preset: "1080p", gbPerHour: 1, hdrPreference: "auto" };
export function validStreamingProfile(value: unknown): value is StreamingProfile {
  if (!value || typeof value !== "object") return false;
  const profile = value as StreamingProfile;
  return (profile.hdrPreference === undefined || HDR_PREFERENCES.includes(profile.hdrPreference)) && STREAMING_PRESETS.some(preset => preset.id === profile.preset) && typeof profile.gbPerHour === "number" && Number.isFinite(profile.gbPerHour) && profile.gbPerHour >= 0.25 && profile.gbPerHour <= 10;
}
export function normalizeStreamingProfile(value: unknown): StreamingProfile {
  return validStreamingProfile(value) ? { preset: value.preset, gbPerHour: value.gbPerHour, hdrPreference: value.hdrPreference ?? "auto" } : { ...DEFAULT_STREAMING_PROFILE };
}

export interface StreamingContext extends HdrContext { dynamicRange?: DynamicRange; runtimeMinutes?: number | null; mediaType?: "series" | "movie"; seasonEpisodeCount?: number | null; episode?: number | null; individualFile?: boolean; }
export function streamingTargetBytes(profile: StreamingProfile, context: StreamingContext = {}) {
  const runtime = context.runtimeMinutes && context.runtimeMinutes > 0 ? context.runtimeMinutes : context.mediaType === "series" ? 45 : 120;
  return profile.gbPerHour * 1_000_000_000 * runtime / 60;
}
export function streamingFit(title: string, size: number | null, profile: StreamingProfile, context: StreamingContext = {}) {
  const preferred = Number(profile.preset.replace("p", ""));
  const resolution = /\b(?:2160p|4k)\b/i.test(title) ? 2160 : /\b1080p\b/i.test(title) ? 1080 : /\b720p\b/i.test(title) ? 720 : /\b(?:480|540|576)p\b/i.test(title) ? 480 : null;
  const resolutionFit = resolution ? 1 / (1 + Math.abs(Math.log2(resolution / preferred))) : 0.35;
  // Indexers report the torrent's total size; do not treat a season pack as one episode.
  const pack = !context.individualFile && context.mediaType === "series" && /\b(?:s\d{1,2}|season[ ._-]*\d+)\b/i.test(title) && !/\bs\d{1,2}[ ._-]*e\d{1,3}\b|\b\d{1,2}x\d{1,3}\b/i.test(title);
  const bytes = pack ? context.seasonEpisodeCount && size ? size / context.seasonEpisodeCount : null : size;
  const sizeFit = bytes && bytes > 0 ? 1 / (1 + Math.abs(Math.log2(bytes / streamingTargetBytes(profile, context)))) : 0.25;
  return (context.hdrCapabilities ? dynamicRangeFit(title, profile.hdrPreference, context.hdrCapabilities, context.dynamicRange) : 0) + resolutionFit * 1_000 + sizeFit * 500;
}
export function nearStreamingTarget(title: string, size: number | null, profile: StreamingProfile, context: StreamingContext = {}) {
  const target = streamingTargetBytes(profile, context);
  const resolution = profile.preset === "2160p" ? /\b(?:2160p|4k)\b/i : new RegExp(`\\b${profile.preset}\\b`, "i");
  const hdrFit = context.hdrCapabilities ? dynamicRangeFit(title, profile.hdrPreference, context.hdrCapabilities, context.dynamicRange) : 0;
  const wantsHdr = context.hdrCapabilities && profile.hdrPreference !== "sdr" && Object.values(context.hdrCapabilities).some(value => value === true);
  return Boolean((!wantsHdr || hdrFit >= 3000) && hdrFit >= 0 && size && size >= target * 0.75 && size <= target * 1.25 && resolution.test(title));
}
