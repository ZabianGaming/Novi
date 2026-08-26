import type { ItemId, SourceId } from "../domain/ids.ts";

export type MediaProtocol = "file" | "https" | "r2";
export type MediaSourceProviderId = "local" | "torbox" | "r2";
export type MediaStreamType = "video" | "audio" | "subtitle" | "attachment" | "data";

export interface MediaStream {
  id: string;
  sourceId: SourceId;
  index: number;
  type: MediaStreamType;
  codec: string;
  profile: string | null;
  level: number | null;
  bitRate: number | null;
  bitDepth: number | null;
  width: number | null;
  height: number | null;
  frameRate: number | null;
  channels: number | null;
  sampleRate: number | null;
  language: string | null;
  title: string | null;
  isDefault: boolean;
  isForced: boolean;
  isHearingImpaired: boolean;
  isAttachment: boolean;
}

export interface MediaSource {
  id: SourceId;
  itemId: ItemId;
  provider: MediaSourceProviderId;
  protocol: MediaProtocol;
  displayName: string;
  container: string | null;
  size: number | null;
  durationSeconds: number | null;
  overallBitRate: number | null;
  seekable: boolean;
  requiresOpening: boolean;
  supportsRange: boolean;
  available: boolean;
  fingerprint: string;
  probeVersion: number;
  streams: MediaStream[];
}

export interface OpenedMediaSource {
  handleId: string;
  sourceId: SourceId;
  input: string;
  expiresAt: string | null;
  closeToken: string;
  supportsRange: boolean;
}

export interface PublicMediaSourceDto extends Omit<MediaSource, "streams"> { streams: Array<Omit<MediaStream, "sourceId">> }

export function toPublicMediaSource(source: MediaSource): PublicMediaSourceDto {
  return { ...source, streams: source.streams.map((value) => { const { sourceId, ...stream } = value; void sourceId; return stream; }) };
}
