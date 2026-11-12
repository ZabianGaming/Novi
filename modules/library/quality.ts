export interface QualityStream { codecType: string; codecName: string | null; width: number | null; height: number | null; channels: number | null }
export interface QualitySummary { resolution?: string; videoCodec?: string; audio?: string; sizeBytes?: number; container?: string; durationSeconds?: number }

const STANDARD_HEIGHTS = [2160, 1440, 1080, 720, 576, 480];
const SNAP_TOLERANCE = 0.15;
const CODEC_NAMES: Record<string, string> = { h264: "H.264", avc: "H.264", avc1: "H.264", hevc: "HEVC", h265: "HEVC", av1: "AV1", vp9: "VP9", vp8: "VP8" };
const AUDIO_LAYOUTS: Record<number, string> = { 1: "Mono", 2: "Stereo", 6: "5.1", 8: "7.1" };

/**
 * Snap to the nearest standard height so a cropped 816-line or 1076-line encode
 * still reads the way a viewer expects. Width counts too: a 1920×804 scope
 * encode is a 1080p file and 3840×1600 is 2160p, though their heights are lower.
 * A size nowhere near a standard is reported as itself rather than rounded into
 * a claim that is not true.
 */
export function resolutionLabel(height: number | null | undefined, width?: number | null) {
  if (typeof height !== "number" || !Number.isFinite(height) || height <= 0) return undefined;
  const effective = typeof width === "number" && Number.isFinite(width) && width > 0 ? Math.max(height, width * 9 / 16) : height;
  const nearest = STANDARD_HEIGHTS.reduce((best, standard) => Math.abs(standard - effective) < Math.abs(best - effective) ? standard : best);
  return `${Math.abs(nearest - effective) <= nearest * SNAP_TOLERANCE ? nearest : Math.round(effective)}p`;
}

/** Resolution token from a release or file name, used only when no probe exists. */
export function resolutionHint(name: string | null | undefined) {
  const match = /(?:^|[^a-z0-9])(2160p|4k|uhd|1440p|1080p|1080i|720p|576p|480p)(?![a-z0-9])/i.exec(name ?? "");
  if (!match) return undefined;
  const token = match[1].toLowerCase();
  return token === "4k" || token === "uhd" ? "2160p" : token === "1080i" ? "1080p" : token;
}

/**
 * The file's own resolution for playback info: probed frame size first, then a
 * provider's source metadata, then the name. Never the decoded output size,
 * which reflects conversion or a lower quality choice.
 */
export function sourceResolution(frames: Array<{ width?: number | null; height?: number | null } | null | undefined>, names: Array<string | null | undefined>): { label: string; width: number | null; height: number | null; basis: "probe" | "name" } | null {
  for (const frame of frames) {
    const label = resolutionLabel(frame?.height, frame?.width);
    if (label && frame) return { label, width: frame.width ?? null, height: frame.height ?? null, basis: "probe" };
  }
  for (const name of names) { const label = resolutionHint(name); if (label) return { label, width: null, height: null, basis: "name" }; }
  return null;
}

export function codecLabel(name: string | null | undefined) {
  if (typeof name !== "string" || !name.trim()) return undefined;
  const key = name.trim().toLowerCase();
  return CODEC_NAMES[key] ?? key.toUpperCase();
}

export function audioLabel(channels: number | null | undefined) {
  if (typeof channels !== "number" || !Number.isFinite(channels) || channels <= 0) return undefined;
  return AUDIO_LAYOUTS[channels] ?? `${channels}ch`;
}

/** Summarize one stored file for display. Missing probe data is omitted, never invented. */
export function describeQuality(streams: QualityStream[], file: { size?: number | null } | null, asset: { container?: string | null; duration?: number | null } | null): QualitySummary {
  const video = streams.find((stream) => stream.codecType === "video");
  const audio = streams.find((stream) => stream.codecType === "audio");
  const summary: QualitySummary = {};
  const resolution = resolutionLabel(video?.height, video?.width); if (resolution) summary.resolution = resolution;
  const codec = codecLabel(video?.codecName); if (codec) summary.videoCodec = codec;
  const layout = audioLabel(audio?.channels); if (layout) summary.audio = layout;
  if (typeof file?.size === "number" && file.size > 0) summary.sizeBytes = file.size;
  if (typeof asset?.container === "string" && asset.container) summary.container = asset.container;
  if (typeof asset?.duration === "number" && asset.duration > 0) summary.durationSeconds = asset.duration;
  return summary;
}
