import { ensureNoviSchema } from "../persistence.ts";
import { itemId, sourceId, type ItemId, type SourceId } from "../domain/ids.ts";
import type { MediaSource, MediaSourceProviderId, MediaStream, MediaStreamType } from "./types.ts";
import { SourceStorageError, cloudSourcesEnabled, cloudSourceRecords, sourceRecord, sourceStreamRecords, upsertCloudSources, type SourceRecord, type StreamRecord } from "./cloud-store.ts";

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

export interface MediaSourceRepository {
  get(id: SourceId): Promise<MediaSource | null>;
  listForItem(item: ItemId, availableOnly?: boolean): Promise<MediaSource[]>;
  setAvailability(id: SourceId, available: boolean, error?: string | null): Promise<void>;
}

const SOURCE_SELECT = `SELECT id, item_id AS itemId, provider, protocol, display_name AS displayName, container, size,
 duration_seconds AS durationSeconds, overall_bit_rate AS overallBitRate, seekable, requires_opening AS requiresOpening,
 supports_range AS supportsRange, available, fingerprint, probe_version AS probeVersion FROM media_sources`;
const STREAM_SELECT = `SELECT id, source_id AS sourceId, stream_index AS streamIndex, codec_type AS codecType, codec_name AS codecName,
 profile, level, bit_rate AS bitRate, bit_depth AS bitDepth, width, height, frame_rate AS frameRate, channels,
 sample_rate AS sampleRate, language, title, disposition_default AS dispositionDefault, disposition_forced AS dispositionForced,
 disposition_hearing_impaired AS dispositionHearingImpaired, is_attachment AS isAttachment FROM media_streams WHERE source_id IN`;

function mapStream(row: StreamRow): MediaStream {
  return { id: row.id, sourceId: sourceId(row.sourceId), index: row.streamIndex, type: row.codecType, codec: row.codecName, profile: row.profile, level: row.level, bitRate: row.bitRate, bitDepth: row.bitDepth, width: row.width, height: row.height, frameRate: row.frameRate, channels: row.channels, sampleRate: row.sampleRate, language: row.language, title: row.title, isDefault: Boolean(row.dispositionDefault), isForced: Boolean(row.dispositionForced), isHearingImpaired: Boolean(row.dispositionHearingImpaired), isAttachment: Boolean(row.isAttachment) };
}

export class D1MediaSourceRepository implements MediaSourceRepository {
  private readonly binding?: D1Database;
  constructor(database?: D1Database) { this.binding = database; }
  private get database(): D1Database { if (!this.binding) throw new SourceStorageError(); return this.binding; }

  async get(id: SourceId) {
    if (cloudSourcesEnabled()) { const row = await sourceRecord(this.binding, id); return row ? this.cloudMap(row) : null; }
    await ensureNoviSchema(this.database);
    const row = await this.database.prepare(`${SOURCE_SELECT} WHERE id = ?`).bind(id).first<SourceRow>();
    if (!row) return null;
    const streams = await this.streams([row.id]);
    return this.map(row, streams.get(row.id) ?? []);
  }

  async listForItem(item: ItemId, availableOnly = false) {
    if (cloudSourcesEnabled()) {
      const rows = await cloudSourceRecords({ itemId: item, ...(availableOnly ? { available: true } : {}) });
      const rank = { local: 0, r2: 1, torbox: 2 };
      rows.sort((a, b) => Number(b.available) - Number(a.available) || rank[a.provider] - rank[b.provider] || a.display_name.localeCompare(b.display_name) || a.id.localeCompare(b.id));
      return Promise.all(rows.map((row) => this.cloudMap(row)));
    }
    await ensureNoviSchema(this.database);
    const rows = await this.database.prepare(`${SOURCE_SELECT} WHERE item_id = ?${availableOnly ? " AND available = 1" : ""} ORDER BY available DESC, CASE provider WHEN 'local' THEN 0 WHEN 'r2' THEN 1 ELSE 2 END, display_name`).bind(item).all<SourceRow>();
    const streams = await this.streams(rows.results.map((row) => row.id));
    return rows.results.map((row) => this.map(row, streams.get(row.id) ?? []));
  }

  async setAvailability(id: SourceId, available: boolean, error: string | null = null) {
    if (cloudSourcesEnabled()) { const row = await sourceRecord(this.binding, id); if (row) await upsertCloudSources([{ id: row.id, available, last_error: error?.slice(0, 500) ?? null }]); return; }
    await ensureNoviSchema(this.database);
    await this.database.prepare("UPDATE media_sources SET available = ?, last_error = ?, updated_at = ? WHERE id = ?").bind(available ? 1 : 0, error?.slice(0, 500) ?? null, new Date().toISOString(), id).run();
  }

  private map(row: SourceRow, streams: MediaStream[]): MediaSource {
    return { id: sourceId(row.id), itemId: itemId(row.itemId), provider: row.provider, protocol: row.protocol, displayName: row.displayName, container: row.container, size: row.size, durationSeconds: row.durationSeconds, overallBitRate: row.overallBitRate, seekable: Boolean(row.seekable), requiresOpening: Boolean(row.requiresOpening), supportsRange: Boolean(row.supportsRange), available: Boolean(row.available), fingerprint: row.fingerprint, probeVersion: row.probeVersion, streams };
  }

  private async cloudMap(row: SourceRecord): Promise<MediaSource> {
    return this.map({ id: row.id, itemId: row.item_id, provider: row.provider, protocol: row.protocol, displayName: row.display_name, container: row.container, size: row.size, durationSeconds: row.duration_seconds, overallBitRate: row.overall_bit_rate, seekable: Number(row.seekable), requiresOpening: Number(row.requires_opening), supportsRange: Number(row.supports_range), available: Number(row.available), fingerprint: row.fingerprint, probeVersion: row.probe_version }, (await sourceStreamRecords(this.binding, row.id)).map(cloudStream));
  }

  private async streams(ids: string[]) {
    const grouped = new Map<string, MediaStream[]>();
    if (!ids.length) return grouped;
    const placeholders = ids.map(() => "?").join(",");
    const rows = await this.database.prepare(`${STREAM_SELECT} (${placeholders}) ORDER BY source_id, stream_index`).bind(...ids).all<StreamRow>();
    for (const row of rows.results) grouped.set(row.sourceId, [...(grouped.get(row.sourceId) ?? []), mapStream(row)]);
    return grouped;
  }
}

function cloudStream(row: StreamRecord): MediaStream {
  const camel = Object.fromEntries(Object.entries(row).map(([key, value]) => [key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()), value]));
  return mapStream(camel as unknown as StreamRow);
}
