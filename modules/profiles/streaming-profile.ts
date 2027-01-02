import { dynamicRangeFit, HDR_PREFERENCES, type HdrContext, type HdrPreference, type DynamicRange } from "./dynamic-range.ts";
import { PLAYBACK_QUALITY_PROFILES,playbackQualityId,type PlaybackQualityId,type PlaybackQualityWeights } from "./playback-quality.ts";
export const STREAMING_PRESETS = PLAYBACK_QUALITY_PROFILES;
export type ReleaseLanguagePreference = "english" | "any";
export interface StreamingProfile { preset: PlaybackQualityId; gbPerHour: number; hdrPreference?: HdrPreference; releaseLanguage?: ReleaseLanguagePreference; }
type LegacyStreamingProfile = Omit<StreamingProfile,"preset"> & {preset:"720p"|"1080p"|"2160p"};
export const DEFAULT_STREAMING_PROFILE: StreamingProfile = { preset: "balanced", gbPerHour: 1, hdrPreference: "auto", releaseLanguage: "english" };
export function validStreamingProfile(value: unknown): value is StreamingProfile | LegacyStreamingProfile {
  if (!value || typeof value !== "object") return false;
  const profile = value as StreamingProfile;
  return (profile.releaseLanguage === undefined || profile.releaseLanguage === "english" || profile.releaseLanguage === "any") &&
    (profile.hdrPreference === undefined || HDR_PREFERENCES.includes(profile.hdrPreference)) && playbackQualityId(profile.preset)!==null && typeof profile.gbPerHour === "number" && Number.isFinite(profile.gbPerHour) && profile.gbPerHour >= 0.25 && profile.gbPerHour <= 10;
}
export function normalizeStreamingProfile(value: unknown): StreamingProfile {
  return validStreamingProfile(value) ? {
    preset: playbackQualityId(value.preset)!, gbPerHour: value.gbPerHour,
    hdrPreference: value.hdrPreference ?? "auto", releaseLanguage: value.releaseLanguage ?? "english",
  } : { ...DEFAULT_STREAMING_PROFILE };
}

export interface StreamingContext extends HdrContext { qualityWeights?:PlaybackQualityWeights; dynamicRange?: DynamicRange; runtimeMinutes?: number | null; mediaType?: "series" | "movie"; seasonEpisodeCount?: number | null; episode?: number | null; individualFile?: boolean; }
function runtimeMinutes(context: StreamingContext) {
  const runtime = context.runtimeMinutes && context.runtimeMinutes > 0 ? context.runtimeMinutes : context.mediaType === "series" ? 45 : 120;
  return context.mediaType === "series" ? Math.max(SHORT_EPISODE_MINUTES, runtime) : runtime;
}
export function streamingTargetBytes(profile: StreamingProfile, context: StreamingContext = {}) {
  return Math.min(profile.gbPerHour, sizeLimit(profile)) * 1_000_000_000 * runtimeMinutes(context) / 60;
}
/** Indexers report the torrent's total size; do not treat a season pack as one episode. */
function fileBytes(title: string, size: number | null, context: StreamingContext) {
  const pack = !context.individualFile && context.mediaType === "series" && /\b(?:s\d{1,2}|season[ ._-]*\d+)\b/i.test(title) && !/\bs\d{1,2}[ ._-]*e\d{1,3}\b|\b\d{1,2}x\d{1,3}\b/i.test(title);
  return pack ? context.seasonEpisodeCount && size ? size / context.seasonEpisodeCount : null : size;
}
export function streamingFit(title: string, size: number | null, profile: StreamingProfile, context: StreamingContext = {}) {
  const weights=context.qualityWeights ?? STREAMING_PRESETS.find(preset=>preset.id===playbackQualityId(profile.preset)) ?? STREAMING_PRESETS[1];
  const resolutionFit = playbackResolutionUtility(title);
  const bytes = fileBytes(title, size, context);
  const sizeFit = bytes && bytes > 0 ? 1 / (1 + Math.abs(Math.log2(bytes / streamingTargetBytes(profile, context)))) : 0.25;
  return (context.hdrCapabilities ? dynamicRangeFit(title, profile.hdrPreference, context.hdrCapabilities, context.dynamicRange) : 0) + resolutionFit * weights.quality * 10 + sizeFit * weights.efficientSize * 10;
}
export function nearStreamingTarget(title: string, size: number | null, profile: StreamingProfile, context: StreamingContext = {}) {
  const target = streamingTargetBytes(profile, context);
  const weights=context.qualityWeights ?? STREAMING_PRESETS.find(preset=>preset.id===playbackQualityId(profile.preset)) ?? STREAMING_PRESETS[1];
  const fit=streamingFit(title,size,profile,{...context,hdrCapabilities:undefined});
  const hdrFit = context.hdrCapabilities ? dynamicRangeFit(title, profile.hdrPreference, context.hdrCapabilities, context.dynamicRange) : 0;
  const wantsHdr = context.hdrCapabilities && profile.hdrPreference !== "sdr" && Object.values(context.hdrCapabilities).some(value => value === true);
  return Boolean((!wantsHdr || hdrFit >= 3000) && hdrFit >= 0 && (weights.efficientSize===0 || size && size >= target * 0.75 && size <= target * 1.25) && fit >= (weights.quality+weights.efficientSize)*10*0.85);
}
/** Never save, or choose automatically, a file above this many GB per hour (owner, 2027-01-02). */
const SIZE_LIMIT = { compact: 3, balanced: 3, cinema: 8 } as const;
/** Shorter episodes are sized as this many minutes: a fair copy of one needs more data per minute. */
const SHORT_EPISODE_MINUTES = 22;
const sizeLimit = (profile: StreamingProfile) => SIZE_LIMIT[playbackQualityId(profile.preset) ?? "balanced"];
function maximumBytes(profile: StreamingProfile, context: StreamingContext) {
  const shortEpisode = context.mediaType === "series" && context.runtimeMinutes && context.runtimeMinutes > 0 && context.runtimeMinutes < SHORT_EPISODE_MINUTES;
  return shortEpisode ? streamingTargetBytes(profile, context) * 2 : sizeLimit(profile) * 1_000_000_000 * runtimeMinutes(context) / 60;
}
/** Whether a release's reported size is above the preset's limit. An unknown size is not. */
export function overSizeLimit(title: string, size: number | null, profile: StreamingProfile, context: StreamingContext = {}) {
  const bytes = fileBytes(title, size, context);
  return Boolean(bytes && bytes > maximumBytes(profile, context));
}

/**
 * How well one file suits long-term use. Hosted playback, background searches and
 * the Curator share this, so none rejects what another saved:
 * - good: 1080p or better (4K for Cinema), from half to twice the size target;
 * - larger: the same quality above that range, within the preset's limit;
 * - fallback: lower or unstated resolution, or under half the target. Saved only
 *   when nothing better exists;
 * - null: over the limit, of unknown size, or against the HDR preference.
 */
export type SavedFileLevel = "good" | "larger" | "fallback";
export function savedFileLevel(title: string, size: number | null, profile: StreamingProfile, context: StreamingContext = {}): SavedFileLevel | null {
  if (!size || size <= 0 || size > maximumBytes(profile, context)) return null;
  if (context.hdrCapabilities) {
    const wantsHdr = profile.hdrPreference !== "sdr" && Object.values(context.hdrCapabilities).some(value => value === true);
    if (dynamicRangeFit(title, profile.hdrPreference, context.hdrCapabilities, context.dynamicRange) < (wantsHdr ? 3000 : 0)) return null;
  }
  const target = streamingTargetBytes(profile, context);
  if (playbackResolutionUtility(title) < (playbackQualityId(profile.preset) === "cinema" ? 1 : 0.76) || size < target * 0.5) return "fallback";
  return size <= target * 2 ? "good" : "larger";
}
/** Good enough to stop looking for a better copy. Fallbacks play too, but rechecks keep searching. */
export function acceptableSavedFile(title: string, size: number | null, profile: StreamingProfile, context: StreamingContext = {}) {
  const level = savedFileLevel(title, size, profile, context);
  return level === "good" || level === "larger";
}
export function playbackResolutionUtility(title:string) {if (/\b(?:2160p|4k)\b/i.test(title)) return 1;if (/\b1080p\b/i.test(title)) return .76;if (/\b720p\b/i.test(title)) return .48;if (/\b(?:480|540|576)p\b|\bsd\b/i.test(title)) return .22;return .4;}
