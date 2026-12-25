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
export function streamingTargetBytes(profile: StreamingProfile, context: StreamingContext = {}) {
  const runtime = context.runtimeMinutes && context.runtimeMinutes > 0 ? context.runtimeMinutes : context.mediaType === "series" ? 45 : 120;
  return profile.gbPerHour * 1_000_000_000 * runtime / 60;
}
export function streamingFit(title: string, size: number | null, profile: StreamingProfile, context: StreamingContext = {}) {
  const weights=context.qualityWeights ?? STREAMING_PRESETS.find(preset=>preset.id===playbackQualityId(profile.preset)) ?? STREAMING_PRESETS[1];
  const resolutionFit = playbackResolutionUtility(title);
  // Indexers report the torrent's total size; do not treat a season pack as one episode.
  const pack = !context.individualFile && context.mediaType === "series" && /\b(?:s\d{1,2}|season[ ._-]*\d+)\b/i.test(title) && !/\bs\d{1,2}[ ._-]*e\d{1,3}\b|\b\d{1,2}x\d{1,3}\b/i.test(title);
  const bytes = pack ? context.seasonEpisodeCount && size ? size / context.seasonEpisodeCount : null : size;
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
/** Whether one episode file of a season pack is acceptable for the profile.
 * nearStreamingTarget means "practically the ideal file" (a 1080p Balanced file
 * must land within ~3% of the target size), which no real pack satisfies on
 * every episode. A pack only needs each file to be in a sensible range: no
 * conflict with the HDR preference, not SD (at least 1080p for Cinema), and
 * between half and twice the size target. Packs are then ranked by fit. */
export function acceptableSeasonPackFile(title: string, size: number | null, profile: StreamingProfile, context: StreamingContext = {}, maximum = 2) {
  const weights = context.qualityWeights ?? STREAMING_PRESETS.find(preset => preset.id === playbackQualityId(profile.preset)) ?? STREAMING_PRESETS[1];
  if (context.hdrCapabilities && dynamicRangeFit(title, profile.hdrPreference, context.hdrCapabilities, context.dynamicRange) < 0) return false;
  // Unlabelled resolution (0.4) passes outside Cinema; known SD never does.
  if (playbackResolutionUtility(title) < (playbackQualityId(profile.preset) === "cinema" ? 0.76 : 0.4)) return false;
  if (weights.efficientSize === 0) return true;
  const target = streamingTargetBytes(profile, context);
  return Boolean(size && size >= target * 0.5 && size <= target * maximum);
}
/** A pack holding every episode of a show may run larger per episode (owner, 2026-12-24). */
export const WHOLE_SHOW_MAXIMUM = 3;
/** Whether a saved link's file is good enough to play and to count as covered.
 * Hosted playback and the Curator share this rule, so neither rejects what the
 * other saved: 1080p or better (4K for Cinema), between half and twice the size
 * target (three times for whole-show packs), and the HDR preference respected. */
export function acceptableSavedFile(title: string, size: number | null, profile: StreamingProfile, context: StreamingContext = {}, wholeShow = false) {
  if (playbackResolutionUtility(title) < (playbackQualityId(profile.preset) === "cinema" ? 1 : 0.76)) return false;
  const wantsHdr = context.hdrCapabilities && profile.hdrPreference !== "sdr" && Object.values(context.hdrCapabilities).some(value => value === true);
  if (wantsHdr && dynamicRangeFit(title, profile.hdrPreference, context.hdrCapabilities!, context.dynamicRange) < 3000) return false;
  return acceptableSeasonPackFile(title, size, profile, context, wholeShow ? WHOLE_SHOW_MAXIMUM : 2);
}
export function playbackResolutionUtility(title:string) {if (/\b(?:2160p|4k)\b/i.test(title)) return 1;if (/\b1080p\b/i.test(title)) return .76;if (/\b720p\b/i.test(title)) return .48;if (/\b(?:480|540|576)p\b|\bsd\b/i.test(title)) return .22;return .4;}
