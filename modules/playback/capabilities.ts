export type PlaybackMethod = "direct-play" | "direct-stream" | "audio-transcode" | "video-transcode";
export type PlaybackReason =
  | "media-probe-incomplete" | "container-unsupported" | "video-codec-unsupported" | "video-profile-unsupported"
  | "video-level-unsupported" | "video-resolution-unsupported" | "video-bitrate-unsupported" | "hdr-unsupported"
  | "audio-codec-unsupported" | "audio-channels-unsupported" | "audio-bitrate-unsupported" | "subtitle-unsupported" | "subtitle-burn-in-required";

export interface MediaStreamCapability {
  index: number; codecType: string; codecName: string; profile?: string | null; level?: number | null; bitRate?: number | null;
  sampleRate?: number | null; channels?: number | null; width?: number | null; height?: number | null; pixelFormat?: string | null;
  frameRate?: number | null; colorTransfer?: string | null; language?: string | null; title?: string | null; forced?: boolean; default?: boolean; hearingImpaired?: boolean;
}

export interface MediaSourceCapability { container: string | null; fileName?: string | null; bitRate?: number | null; streams: MediaStreamCapability[] }
export interface DeviceProfile {
  containers: ReadonlySet<string>; videoCodecs: ReadonlySet<string>; audioCodecs: ReadonlySet<string>; subtitleCodecs: ReadonlySet<string>;
  maxWidth: number; maxHeight: number; maxVideoBitRate: number; maxAudioBitRate: number; maxAudioChannels: number; maxH264Level: number; supportsHdr: boolean;
}
export interface PlaybackDecision { method: PlaybackMethod; reasons: PlaybackReason[]; videoStreamIndex: number | null; audioStreamIndex: number | null; subtitleStreamIndex: number | null }

export const HTML5_BROWSER_PROFILE: DeviceProfile = {
  containers: new Set(["mp4", "mov", "webm"]), videoCodecs: new Set(["h264", "avc", "vp8", "vp9"]), audioCodecs: new Set(["aac", "mp3", "vorbis"]), subtitleCodecs: new Set(["webvtt", "vtt"]),
  maxWidth: 3840, maxHeight: 2160, maxVideoBitRate: 50_000_000, maxAudioBitRate: 640_000, maxAudioChannels: 2, maxH264Level: 52, supportsHdr: false,
};

export function decidePlayback(source: MediaSourceCapability, profile: DeviceProfile = HTML5_BROWSER_PROFILE): PlaybackDecision {
  const video = source.streams.find((stream) => stream.codecType === "video") ?? null;
  const audio = source.streams.find((stream) => stream.codecType === "audio") ?? null;
  const subtitle = source.streams.find((stream) => stream.codecType === "subtitle" && (stream.default || stream.forced)) ?? null;
  const reasons: PlaybackReason[] = [];
  if (!video && !audio) reasons.push("media-probe-incomplete");
  const containers = normalizedContainers(source.container, source.fileName);
  if (!containers.some((container) => profile.containers.has(container))) reasons.push("container-unsupported");
  if (video) {
    const codec = normalizedCodec(video.codecName);
    if (!profile.videoCodecs.has(codec)) reasons.push("video-codec-unsupported");
    if (codec === "h264" && video.level && video.level > profile.maxH264Level) reasons.push("video-level-unsupported");
    if (video.width && video.height && (video.width > profile.maxWidth || video.height > profile.maxHeight)) reasons.push("video-resolution-unsupported");
    if (video.bitRate && video.bitRate > profile.maxVideoBitRate) reasons.push("video-bitrate-unsupported");
    if (isHdr(video) && !profile.supportsHdr) reasons.push("hdr-unsupported");
  }
  if (audio) {
    if (!profile.audioCodecs.has(normalizedCodec(audio.codecName))) reasons.push("audio-codec-unsupported");
    if (audio.channels && audio.channels > profile.maxAudioChannels) reasons.push("audio-channels-unsupported");
    if (audio.bitRate && audio.bitRate > profile.maxAudioBitRate) reasons.push("audio-bitrate-unsupported");
  }
  if (subtitle && !profile.subtitleCodecs.has(normalizedCodec(subtitle.codecName))) reasons.push(subtitle.forced ? "subtitle-burn-in-required" : "subtitle-unsupported");
  const videoReasons = new Set<PlaybackReason>(["media-probe-incomplete", "video-codec-unsupported", "video-profile-unsupported", "video-level-unsupported", "video-resolution-unsupported", "video-bitrate-unsupported", "hdr-unsupported", "subtitle-burn-in-required"]);
  const audioReasons = new Set<PlaybackReason>(["audio-codec-unsupported", "audio-channels-unsupported", "audio-bitrate-unsupported"]);
  const method: PlaybackMethod = reasons.some((reason) => videoReasons.has(reason)) ? "video-transcode"
    : reasons.some((reason) => audioReasons.has(reason)) ? "audio-transcode"
      : reasons.includes("container-unsupported") || reasons.includes("subtitle-unsupported") ? "direct-stream" : "direct-play";
  return { method, reasons: [...new Set(reasons)], videoStreamIndex: video?.index ?? null, audioStreamIndex: audio?.index ?? null, subtitleStreamIndex: subtitle?.index ?? null };
}

function normalizedContainers(container: string | null, fileName?: string | null) {
  const values = (container || "").toLowerCase().split(",").map((value) => value.trim()).filter(Boolean).map((value) => value === "matroska" ? "mkv" : value === "quicktime" ? "mov" : value);
  const extension = fileName?.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  if (extension) values.push(extension === "m4v" ? "mp4" : extension);
  return [...new Set(values)];
}
function normalizedCodec(codec: string) { const value = codec.toLowerCase(); return value === "avc1" || value === "h.264" ? "h264" : value === "h.265" || value === "x265" ? "hevc" : value === "subrip" ? "srt" : value; }
function isHdr(stream: MediaStreamCapability) { return ["smpte2084", "arib-std-b67"].includes((stream.colorTransfer || "").toLowerCase()) || /10|12/.test(stream.pixelFormat || "") && /bt2020/i.test(stream.title || ""); }
