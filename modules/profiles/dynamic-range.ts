export type HdrPreference = "auto" | "sdr" | "hdr";
export type DynamicRange = "sdr" | "hdr10" | "hlg" | "dolby-vision" | "unknown";
export interface HdrCapabilities { supportsHdr10: boolean; supportsHlg: boolean; supportsDolbyVision: boolean; maxWidth?: number; maxHeight?: number; maxBitRate?: number; videoCodecs?: string[] }
export interface HdrContext { hdrCapabilities?: Partial<HdrCapabilities> }
export const HDR_PREFERENCES = ["auto", "sdr", "hdr"] as const;

export function dynamicRangeHint(name: string): DynamicRange {
  if (/\bhdr10(?:plus)?\b/i.test(name)) return "hdr10";
  if (/\b(?:dolby[ ._-]?vision|dovi|dv)\b/i.test(name)) return "dolby-vision";
  if (/\bhlg\b/i.test(name)) return "hlg";
  if (/\b(?:hdr10\+?|hdr10plus|hdr)\b/i.test(name)) return "hdr10";
  return /\bsdr\b/i.test(name) ? "sdr" : "unknown";
}

export function dynamicRangeFromProbe(streams: Array<{ codecType?: string; colorTransfer?: string | null; dolbyVisionProfile?: number | null; dolbyVisionCompatibilityId?: number | null }>): DynamicRange {
  const video = streams.find(stream => stream.codecType === "video");
  if (!video) return "unknown";
  if (video.dolbyVisionProfile != null && video.dolbyVisionCompatibilityId !== 1) return "dolby-vision";
  if (video.colorTransfer === "smpte2084" || video.dolbyVisionCompatibilityId === 1) return "hdr10";
  if (video.colorTransfer === "arib-std-b67") return "hlg";
  return video.colorTransfer && !["unknown", "unspecified"].includes(video.colorTransfer) ? "sdr" : "unknown";
}

export function acceptsDynamicRange(format: DynamicRange, preference: HdrPreference = "auto", capabilities: Partial<HdrCapabilities> = {}) {
  if (format === "sdr" || format === "unknown") return true;
  if (preference === "sdr") return false;
  return format === "hdr10" ? capabilities.supportsHdr10 === true : format === "hlg" ? capabilities.supportsHlg === true : capabilities.supportsDolbyVision === true;
}

/** Preference ranks within compatible cache hits; it never makes an HDR-only device requirement. */
export function dynamicRangeFit(name: string, preference: HdrPreference = "auto", capabilities: Partial<HdrCapabilities> = {}, format: DynamicRange = dynamicRangeHint(name)) {
  if (!acceptsDynamicRange(format, preference, capabilities)) return -100_000;
  const preferHdr = preference !== "sdr" && (capabilities.supportsHdr10 || capabilities.supportsHlg || capabilities.supportsDolbyVision);
  return preferHdr ? format !== "sdr" && format !== "unknown" ? 3_000 : 0 : format === "sdr" ? 100 : 0;
}

export function dynamicRangeFileHint(release: string, file: string) {
  const format = dynamicRangeHint(file);
  return format === "unknown" ? dynamicRangeHint(release) : format;
}

/** Avoid acquiring labelled HDR sizes that the final probe would reject anyway. */
export function acceptsHdrRelease(name: string, preference: HdrPreference = "auto", caps: Partial<HdrCapabilities> = {}) {
  const format = dynamicRangeHint(name);
  if (!acceptsDynamicRange(format, preference, caps)) return false;
  if (format === "unknown" || format === "sdr") return true;
  const dimensions = /\b(?:2160p|4k)\b/i.test(name) ? [3840, 2160] : /\b1080[pi]\b/i.test(name) ? [1920, 1080] : /\b720p\b/i.test(name) ? [1280, 720] : null;
  return !dimensions || (!caps.maxWidth || dimensions[0] <= caps.maxWidth) && (!caps.maxHeight || dimensions[1] <= caps.maxHeight);
}

export function acceptsHdrProbe(probe: { format: DynamicRange; video?: { codecName: string; width: number | null; height: number | null }; bitRate?: number | null }, preference: HdrPreference = "auto", caps: Partial<HdrCapabilities> = {}) {
  if (!acceptsDynamicRange(probe.format, preference, caps)) return false;
  if (probe.format === "sdr" || probe.format === "unknown") return true;
  const video = probe.video;
  return (!video || !caps.videoCodecs || caps.videoCodecs.includes(video.codecName.toLowerCase())) &&
    (!video?.width || !caps.maxWidth || video.width <= caps.maxWidth) &&
    (!video?.height || !caps.maxHeight || video.height <= caps.maxHeight) &&
    (!probe.bitRate || !caps.maxBitRate || probe.bitRate <= caps.maxBitRate);
}
