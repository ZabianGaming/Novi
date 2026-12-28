import type { NormalizedIndexerResult } from "../indexers/types";
import { BUILT_IN_SEARCH_PROFILES, type SearchProfile } from "../profiles/search-profiles.ts";
import { animeAudioTier } from "./anime.ts";
import { LATIN_DUAL_PENALTY, mayDefaultToSpanish } from "./unwanted-release.ts";
import { streamingFit, playbackResolutionUtility, type StreamingContext } from "../profiles/streaming-profile.ts";

const INCOMPATIBLE_VIDEO = /(?:^|[ ._-])(x265|h[ ._-]?265|hevc|av1|xvid)(?:[ ._-]|$)/i;
const INCOMPATIBLE_AUDIO = /(?:^|[ ._-])(e[ ._-]?ac[ ._-]?3|ac[ ._-]?3|ddp(?:2|5|7)?[ ._-]?\d|dd[ ._-]?[257][ ._-]?1|dd\+|true[ ._-]?hd|dts(?:[ ._-]?hd)?|atmos|flac|opus)(?:[ ._-]|$)/i;
const INCOMPATIBLE_CONTAINER = /\.(mkv|avi)(?:$|[?#])/i;
const MP4 = /(?:^|[ ._-])(?:mp4|m4v)(?:[ ._-]|$)/i;
const H264 = /(?:^|[ ._-])(?:x264|h[ ._-]?264|avc)(?:[ ._-]|$)/i;
const AAC = /(?:^|[ ._-])aac(?:[ ._-]|$)/i;

export function rankBrowserCandidates(candidates: NormalizedIndexerResult[], profile: SearchProfile = BUILT_IN_SEARCH_PROFILES[1], options: StreamingContext & { isAnime?: boolean } = {}) {
  const sizes = candidates.flatMap((candidate) => candidate.size && candidate.size > 0 ? [Math.log2(candidate.size)] : []);
  const extent = sizes.length ? { min: Math.min(...sizes), max: Math.max(...sizes) } : null;
  return [...candidates].sort((left, right) => {
    if (options.isAnime) {
      const audio = animeAudioTier(right.title) - animeAudioTier(left.title);
      if (audio) return audio;
    }
    return candidateScore(right, profile, extent, options) - candidateScore(left, profile, extent, options);
  });
}

export function isBrowserCompatibleName(value: string) {
  return !INCOMPATIBLE_VIDEO.test(value) && !INCOMPATIBLE_AUDIO.test(value) && !INCOMPATIBLE_CONTAINER.test(value);
}

export function candidateScore(candidate: NormalizedIndexerResult, profile: SearchProfile, sizeExtent?: { min: number; max: number } | null, context: StreamingContext = {}) {
  const title = candidate.title;
  const quality = playbackResolutionUtility(title) * profile.quality * 2;
  const efficiency = sizeUtility(candidate.size, sizeExtent) * profile.efficientSize * 2;
  const compatibility = (isBrowserCompatibleName(title) ? 24 : 0) + (MP4.test(title) ? 8 : 0) + (AAC.test(title) ? 5 : 0) + (H264.test(title) ? 4 : 0);
  const source = /\b(?:remux|blu[ ._-]?ray|b[rd]rip)\b/i.test(title) ? profile.quality * 0.2 : /\bweb[ ._-]?(?:dl|rip)\b/i.test(title) ? profile.quality * 0.1 : 0;
  const availability = Math.min(60, Math.log2(Math.max(0, candidate.seeders ?? 0) + 1) * 10);
  const legacy = quality + efficiency + compatibility + source + availability;
  const score = profile.streaming ? streamingFit(title, candidate.size, profile.streaming, {...context,qualityWeights:profile}) + legacy * 0.01 : legacy;
  // Never below zero: saved link scores must not be negative.
  return mayDefaultToSpanish(title) ? Math.max(Math.min(score, 0), score - LATIN_DUAL_PENALTY) : score;
}

function sizeUtility(size: number | null, extent?: { min: number; max: number } | null) { if (!size || !extent || extent.max <= extent.min) return 0.5; return 1 - (Math.log2(size) - extent.min) / (extent.max - extent.min); }
