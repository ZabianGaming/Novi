import { dynamicRangeFileHint } from "../profiles/dynamic-range.ts";
import type { DeviceProfile } from "../devices/types.ts";

/** Filename hints only: unknown codecs remain eligible for browser validation. */
export function directFormatAllowed(name: string, input: { directOnly?: boolean; download?: boolean; providerStreaming?: boolean; deviceProfile?: Pick<DeviceProfile, "directPlayProfiles"> }, releaseName = "") {
  if (!input.directOnly || !input.deviceProfile) return true;
  const extension = name?.match(/\.(mkv|mp4|m4v|webm|avi|mov)$/i)?.[1]?.toLowerCase();
  const container = extension === "m4v" ? "mp4" : extension;
  const codec = input.download ? null : videoCodecHint(name) ?? videoCodecHint(releaseName);
  if (!container && !codec) return true;
  const conversion = input.providerStreaming && !input.download && ["h264", "hevc"].includes(codec ?? "h264") && ["sdr", "unknown"].includes(dynamicRangeFileHint(releaseName, name))
    && input.deviceProfile.directPlayProfiles.some(profile => profile.videoCodecs.includes("h264") && profile.audioCodecs?.includes("aac"));
  return Boolean(conversion) || input.deviceProfile.directPlayProfiles.some(profile => (!container || input.providerStreaming && !input.download || profile.container.includes(container)) && (!codec || profile.videoCodecs.includes(codec)));
}

export function videoCodecHint(name: string) {
  if (/\b(?:hevc|[xh][ ._-]?265|hvc1|hev1)\b/i.test(name)) return "hevc";
  if (/\b(?:av1|av01)\b/i.test(name)) return "av1";
  if (/\b(?:vp9|vp09)\b/i.test(name)) return "vp9";
  if (/\b(?:[xh][ ._-]?264|avc|avc1)\b/i.test(name)) return "h264";
  return null;
}
