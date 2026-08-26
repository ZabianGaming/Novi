import { deviceId } from "../domain/ids.ts";
import type { DeviceProfile } from "./types.ts";

export function conservativeWebProfile(id: string, name = "Web browser", client = "Novi Web"): DeviceProfile {
  return { id: deviceId(id), name, client, profileVersion: 1, maxStreamingBitRate: 20_000_000, maxStaticBitRate: 50_000_000, maxWidth: 1920, maxHeight: 1080, supportsHdr10: false, supportsHlg: false, supportsDolbyVision: false,
    directPlayProfiles: [{ container: ["mp4", "m4a", "m4b", "mp3", "aac", "flac", "ogg", "opus", "webm"], videoCodecs: ["h264", "vp9"], audioCodecs: ["aac", "mp3", "flac", "opus", "vorbis"], conditions: [] }],
    transcodingProfiles: [{ protocol: "hls-fmp4", container: "mp4", videoCodec: "h264", audioCodec: "aac", maxAudioChannels: 2 }],
    codecProfiles: [], subtitleProfiles: [{ format: "vtt", method: "external" }, { format: "webvtt", method: "external" }, { format: "srt", method: "convert" }, { format: "ass", method: "burn-in" }, { format: "pgs", method: "burn-in" }] };
}

export function normalizeDeviceProfile(value: unknown, id: string, name: string, client: string): DeviceProfile {
  const base = conservativeWebProfile(id, name, client);
  if (!value || typeof value !== "object") return base;
  const input = value as Record<string, unknown>;
  const number = (key: string, fallback: number, min: number, max: number) => typeof input[key] === "number" && Number.isFinite(input[key]) ? Math.max(min, Math.min(max, input[key])) : fallback;
  return { ...base, profileVersion: Math.trunc(number("profileVersion", 1, 1, 1_000)), maxStreamingBitRate: Math.trunc(number("maxStreamingBitRate", base.maxStreamingBitRate, 128_000, 500_000_000)), maxStaticBitRate: Math.trunc(number("maxStaticBitRate", base.maxStaticBitRate, 128_000, 1_000_000_000)), maxWidth: Math.trunc(number("maxWidth", base.maxWidth, 320, 16_384)), maxHeight: Math.trunc(number("maxHeight", base.maxHeight, 240, 8_640)), supportsHdr10: input.supportsHdr10 === true, supportsHlg: input.supportsHlg === true, supportsDolbyVision: input.supportsDolbyVision === true, directPlayProfiles: normalizeDirectPlay(input.directPlayProfiles,base.directPlayProfiles) };
}

const CONTAINERS=new Set(["mp4","m4v","mov","m4a","m4b","mp3","aac","flac","ogg","opus","webm","mkv"]);const VIDEO=new Set(["h264","hevc","vp8","vp9","av1"]);const AUDIO=new Set(["aac","mp3","flac","opus","vorbis","ac3","eac3"]);
function normalizeDirectPlay(value:unknown,fallback:DeviceProfile["directPlayProfiles"]){if(!Array.isArray(value))return fallback;const result=value.slice(0,8).flatMap((entry)=>{if(!entry||typeof entry!=="object")return[];const row=entry as Record<string,unknown>;const list=(input:unknown,allowed:Set<string>)=>Array.isArray(input)?[...new Set(input.map(String).map(item=>item.toLowerCase()).filter(item=>allowed.has(item)))].slice(0,20):[];const container=list(row.container,CONTAINERS);if(!container.length)return[];return[{container,videoCodecs:list(row.videoCodecs,VIDEO),audioCodecs:list(row.audioCodecs,AUDIO),conditions:[]}]} );return result.length?result:fallback}
