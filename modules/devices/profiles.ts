import { deviceId } from "../domain/ids.ts";
import type { DeviceProfile } from "./types.ts";

export function conservativeWebProfile(id: string, name = "Web browser", client = "Novi Web"): DeviceProfile {
  return { id: deviceId(id), name, client, profileVersion: 1, maxStreamingBitRate: 20_000_000, maxStaticBitRate: 50_000_000, maxWidth: 1920, maxHeight: 1080, supportsHdr10: false, supportsHlg: false, supportsDolbyVision: false,
    directPlayProfiles: [{ container: ["mp4", "webm"], videoCodecs: ["h264", "vp9"], audioCodecs: ["aac", "mp3", "opus", "vorbis"], conditions: [] }],
    transcodingProfiles: [{ protocol: "hls-fmp4", container: "mp4", videoCodec: "h264", audioCodec: "aac", maxAudioChannels: 2 }],
    codecProfiles: [], subtitleProfiles: [{ format: "vtt", method: "external" }, { format: "webvtt", method: "external" }, { format: "srt", method: "convert" }, { format: "ass", method: "burn-in" }, { format: "pgs", method: "burn-in" }] };
}

export function normalizeDeviceProfile(value: unknown, id: string, name: string, client: string): DeviceProfile {
  const base = conservativeWebProfile(id, name, client);
  if (!value || typeof value !== "object") return base;
  const input = value as Record<string, unknown>;
  const number = (key: string, fallback: number, min: number, max: number) => typeof input[key] === "number" && Number.isFinite(input[key]) ? Math.max(min, Math.min(max, input[key])) : fallback;
  return { ...base, profileVersion: Math.trunc(number("profileVersion", 1, 1, 1_000)), maxStreamingBitRate: Math.trunc(number("maxStreamingBitRate", base.maxStreamingBitRate, 128_000, 500_000_000)), maxStaticBitRate: Math.trunc(number("maxStaticBitRate", base.maxStaticBitRate, 128_000, 1_000_000_000)), maxWidth: Math.trunc(number("maxWidth", base.maxWidth, 320, 16_384)), maxHeight: Math.trunc(number("maxHeight", base.maxHeight, 240, 8_640)), supportsHdr10: input.supportsHdr10 === true, supportsHlg: input.supportsHlg === true, supportsDolbyVision: input.supportsDolbyVision === true };
}
