import type { DeviceId, SourceId } from "../domain/ids.ts";
import type { PlaybackRendition } from "./renditions.ts";

export const PLAYBACK_REASON_CODES = [
  "video-copy-disabled-by-client", "dynamic-range-incompatible", "hdr-conversion-unavailable",
  "direct-play-disabled-by-user-policy", "remux-disabled-by-user-policy", "transcoding-disabled-by-user-policy",
  "network-bitrate-limit", "container-profile-failed", "video-bit-depth-unsupported", "video-frame-rate-unsupported",
  "media-probe-incomplete", "selected-video-stream-unsupported",
  "requested-resolution-limit", "device-resolution-limit",
  "dolby-vision-unsupported", "audio-sample-rate-unsupported", "selected-audio-stream-unsupported",
  "selected-subtitle-requires-conversion", "source-not-seekable", "source-requires-opening",
  "hardware-path-unavailable", "software-fallback-selected",
] as const;
export type PlaybackReasonCode = typeof PLAYBACK_REASON_CODES[number];
export interface PlaybackReason { code: PlaybackReasonCode; detail?: string }
export type PlaybackMethod = "direct-play" | "remux" | "audio-transcode" | "video-transcode";
export type HardwarePreference = "auto" | "software" | "nvenc" | "qsv" | "vaapi" | "videotoolbox" | "amf";
/** Provider actions describe externally managed processing, not local encoder instructions. */
export interface StreamPlan { action: "copy" | "transcode" | "drop" | "provider"; codec: string | null; bitRate?: number; channels?: number }
export interface SubtitlePlan { action: "none" | "external" | "convert" | "burn-in"; codec: string | null }

export interface PlaybackPlan {
  providerOutputVerified?: boolean;
  sourcePreparation?: { accountScope: string; deviceKey: string };
  id: string;
  method: PlaybackMethod;
  sourceId: SourceId;
  deviceProfileId: DeviceId;
  selectedVideoStream: number | null;
  selectedAudioStream: number | null;
  selectedSubtitleStream: number | null;
  outputContainer: string;
  protocol: "file" | "hls-ts" | "hls-fmp4";
  video: StreamPlan;
  audio: StreamPlan;
  subtitle: SubtitlePlan;
  maxBitRate: number;
  reasons: PlaybackReason[];
  hardwarePreference: HardwarePreference;
  renditions: PlaybackRendition[];
  signature: string;
}

export const PLAYBACK_REASON_MESSAGES: Record<PlaybackReasonCode, string> = {
  "video-copy-disabled-by-client": "The browser requested compatible video conversion after a decode failure.",
  "direct-play-disabled-by-user-policy": "Direct play is disabled by your playback policy.",
  "remux-disabled-by-user-policy": "Container conversion is disabled by your playback policy.",
  "transcoding-disabled-by-user-policy": "Transcoding is disabled by your playback policy.",
  "network-bitrate-limit": "The source exceeds the active network bitrate limit.",
  "container-profile-failed": "This device does not support the source container.",
  "requested-resolution-limit": "Video is converted to the selected quality.",
  "device-resolution-limit": "Video exceeds this device's supported resolution.",
  "media-probe-incomplete": "The source must be analyzed before Novi can choose a safe playback method.",
  "selected-video-stream-unsupported": "This device cannot decode the selected video codec.",
  "video-bit-depth-unsupported": "This device does not support the source video bit depth.",
  "video-frame-rate-unsupported": "This device does not support the source frame rate.",
  "dynamic-range-incompatible": "Choose a release matching the device and HDR preference.",
  "hdr-conversion-unavailable": "Choose an SDR release instead of converting HDR video.",
  "dolby-vision-unsupported": "This device does not support the source Dolby Vision profile.",
  "audio-sample-rate-unsupported": "This device does not support the source audio sample rate.",
  "selected-audio-stream-unsupported": "The selected audio stream requires conversion.",
  "selected-subtitle-requires-conversion": "The selected subtitle stream requires conversion.",
  "source-not-seekable": "The selected source cannot seek reliably.",
  "source-requires-opening": "The selected provider source must be prepared before playback.",
  "hardware-path-unavailable": "The requested hardware acceleration path is unavailable.",
  "software-fallback-selected": "Playback is using software encoding after hardware fallback.",
};
