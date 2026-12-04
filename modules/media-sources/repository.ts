import { itemId, sourceId, type ItemId, type SourceId } from "../domain/ids.ts";
import type { MediaSource, MediaSourceProviderId, MediaStream, MediaStreamType } from "./types.ts";
import { cloudSourceRecords, sourceRecord, sourceStreamRecords, upsertCloudSources, type SourceRecord, type StreamRecord } from "./cloud-store.ts";

interface SourceRow {
  id: string; itemId: string; provider: MediaSourceProviderId; protocol: MediaSource["protocol"]; displayName: string;
  container: string | null; size: number | null; durationSeconds: number | null; overallBitRate: number | null;
  seekable: number; requiresOpening: number; supportsRange: number; available: number; fingerprint: string; probeVersion: number;
}
interface StreamRow {
  id: string; sourceId: string; streamIndex: number; codecType: MediaStreamType; codecName: string; profile: string | null;
  level: number | null; bitRate: number | null; bitDepth: number | null; width: number | null; height: number | null;
  frameRate: number | null; channels: number | null; sampleRate: number | null; language: string | null; title: string | null;
  dispositionDefault: number; dispositionForced: number; dispositionHearingImpaired: number; isAttachment: number;
}

interface MediaSourceRepository {
  get(id: SourceId): Promise<MediaSource | null>;
  listForItem(item: ItemId, availableOnly?: boolean): Promise<MediaSource[]>;
  setAvailability(id: SourceId, available: boolean, error?: string | null): Promise<void>;
}

function mapStream(row: StreamRow): MediaStream {
  return { id: row.id, sourceId: sourceId(row.sourceId), index: row.streamIndex, type: row.codecType, codec: row.codecName, profile: row.profile, level: row.level, bitRate: row.bitRate, bitDepth: row.bitDepth, width: row.width, height: row.height, frameRate: row.frameRate, channels: row.channels, sampleRate: row.sampleRate, language: row.language, title: row.title, isDefault: Boolean(row.dispositionDefault), isForced: Boolean(row.dispositionForced), isHearingImpaired: Boolean(row.dispositionHearingImpaired), isAttachment: Boolean(row.isAttachment) };
}

/** Supabase media sources. The database argument is unused and goes in the final cleanup. */
export class D1MediaSourceRepository implements MediaSourceRepository {
  constructor(_database?: D1Database) {}

  async get(id: SourceId) {
    const row = await sourceRecord(undefined, id); return row ? this.cloudMap(row) : null;
  }

  async listForItem(item: ItemId, availableOnly = false) {
    const rows = await cloudSourceRecords({ itemId: item, ...(availableOnly ? { available: true } : {}) });
    const rank = { local: 0, r2: 1, torbox: 2 };
    rows.sort((a, b) => Number(b.available) - Number(a.available) || rank[a.provider] - rank[b.provider] || a.display_name.localeCompare(b.display_name) || a.id.localeCompare(b.id));
    return Promise.all(rows.map((row) => this.cloudMap(row)));
  }

  async setAvailability(id: SourceId, available: boolean, error: string | null = null) {
    const row = await sourceRecord(undefined, id); if (row) await upsertCloudSources([{ id: row.id, available, last_error: error?.slice(0, 500) ?? null }]);
  }

  private map(row: SourceRow, streams: MediaStream[]): MediaSource {
    return { id: sourceId(row.id), itemId: itemId(row.itemId), provider: row.provider, protocol: row.protocol, displayName: row.displayName, container: row.container, size: row.size, durationSeconds: row.durationSeconds, overallBitRate: row.overallBitRate, seekable: Boolean(row.seekable), requiresOpening: Boolean(row.requiresOpening), supportsRange: Boolean(row.supportsRange), available: Boolean(row.available), fingerprint: row.fingerprint, probeVersion: row.probeVersion, streams };
  }

  private async cloudMap(row: SourceRecord): Promise<MediaSource> {
    return this.map({ id: row.id, itemId: row.item_id, provider: row.provider, protocol: row.protocol, displayName: row.display_name, container: row.container, size: row.size, durationSeconds: row.duration_seconds, overallBitRate: row.overall_bit_rate, seekable: Number(row.seekable), requiresOpening: Number(row.requires_opening), supportsRange: Number(row.supports_range), available: Number(row.available), fingerprint: row.fingerprint, probeVersion: row.probe_version }, (await sourceStreamRecords(undefined, row.id)).map(cloudStream));
  }
}

function cloudStream(row: StreamRecord): MediaStream {
  const camel = Object.fromEntries(Object.entries(row).map(([key, value]) => [key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()), value]));
  return mapStream(camel as unknown as StreamRow);
}
