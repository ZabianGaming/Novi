import { planPlayback, type PlaybackRequest } from "./planner.ts";
import type { DeviceProfile } from "../devices/types.ts";
import type { MediaSource } from "../media-sources/types.ts";

/** Filename/container support alone does not establish direct-play compatibility. */
export async function checkResumeCompatibility(source: MediaSource, profile: DeviceProfile, request: PlaybackRequest, maxBitRate: number, needsAppleRemux = false) {
  // Novi’s encoder output channel count is not a browser decoder limit.
  const plan = await planPlayback(source, profile, { ...request, subtitleStreamIndex:"off", ...(needsAppleRemux ? { allowDirectPlay:false } : {}) }, { maxBitRate, adaptiveHls:false, enforceAudioOutputChannels:false });
  return { direct:plan.method === "direct-play", reasons:plan.reasons };
}

/** Prefer normalized HLS for Apple HEVC files with an explicitly incompatible sample-entry. */
export function resumeNeedsAppleRemux(platform: string | null, streams: Array<{ codecType: string; codecName: string; codecTag?: string | null }>) {
  return platform === "iOS" && streams.some(stream => stream.codecType === "video" && ["hevc", "h265"].includes(stream.codecName) && Boolean(stream.codecTag) && stream.codecTag !== "hvc1");
}
