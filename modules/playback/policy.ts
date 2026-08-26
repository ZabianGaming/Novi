import type { HardwarePreference } from "./plan-types.ts";
export interface PlaybackPolicy { allowDirectPlay: boolean; allowRemux: boolean; allowTranscoding: boolean; maxBitRate: number; hardwarePreference: HardwarePreference; preferredAudioLanguages: string[]; preferredSubtitleLanguages: string[]; automaticSubtitles: boolean; hearingImpairedSubtitles: boolean }
export const DEFAULT_PLAYBACK_POLICY: PlaybackPolicy = { allowDirectPlay: true, allowRemux: true, allowTranscoding: true, maxBitRate: 20_000_000, hardwarePreference: "auto", preferredAudioLanguages: ["eng", "en"], preferredSubtitleLanguages: ["eng", "en"], automaticSubtitles: true, hearingImpairedSubtitles: false };

export function effectivePlaybackPolicy(input: Partial<PlaybackPolicy> = {}): PlaybackPolicy {
  return { ...DEFAULT_PLAYBACK_POLICY, ...input, maxBitRate: Math.max(128_000, Math.min(500_000_000, input.maxBitRate ?? DEFAULT_PLAYBACK_POLICY.maxBitRate)), preferredAudioLanguages: input.preferredAudioLanguages?.slice(0, 10) ?? DEFAULT_PLAYBACK_POLICY.preferredAudioLanguages, preferredSubtitleLanguages: input.preferredSubtitleLanguages?.slice(0, 10) ?? DEFAULT_PLAYBACK_POLICY.preferredSubtitleLanguages };
}
