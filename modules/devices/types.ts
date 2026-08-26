import type { DeviceId } from "../domain/ids.ts";

export interface ProfileCondition { property: string; operator: "equals" | "not-equals" | "less-than-equal" | "greater-than-equal" | "contains"; value: string }
export interface DirectPlayProfile { container: string[]; videoCodecs: string[]; audioCodecs: string[]; conditions: ProfileCondition[] }
export interface TranscodingProfile { protocol: "hls-ts" | "hls-fmp4"; container: string; videoCodec: string; audioCodec: string; maxAudioChannels: number }
export interface CodecProfile { type: "video" | "audio"; codec: string; conditions: ProfileCondition[] }
export interface SubtitleProfile { format: string; method: "external" | "embed" | "convert" | "burn-in" }

export interface DeviceProfile {
  id: DeviceId;
  name: string;
  client: string;
  profileVersion: number;
  maxStreamingBitRate: number;
  maxStaticBitRate: number;
  maxWidth: number;
  maxHeight: number;
  supportsHdr10: boolean;
  supportsHlg: boolean;
  supportsDolbyVision: boolean;
  directPlayProfiles: DirectPlayProfile[];
  transcodingProfiles: TranscodingProfile[];
  codecProfiles: CodecProfile[];
  subtitleProfiles: SubtitleProfile[];
}

export interface RegisteredDevice {
  id: DeviceId; userId: string; name: string; client: string; clientVersion: string;
  platform: string | null; profile: DeviceProfile; profileVersion: number; capabilityHash: string | null; lastSeenAt: string; lastLanSeenAt: string | null; lastPublicSeenAt: string | null; revokedAt: string | null; createdAt: string; updatedAt: string;
}
