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
  "hardware-path-unavailable", "software-fallback-selected", "mp4-index-at-end",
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
  /** Audio track TorBox was asked for, counted from 0; link renewals must ask for it again. */
  providerAudioIndex?: number;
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
