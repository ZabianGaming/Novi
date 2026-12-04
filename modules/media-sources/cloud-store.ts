import { catalogConnection } from "../media-items/cloud-catalog.ts";
import type { MediaSourceProviderId } from "./types.ts";
import { wakeBackgroundWork } from "../tasks/wake.ts";

export class SourceStorageError extends Error {
  readonly status = 503;
  readonly code = "source_storage_unavailable";
  constructor() { super("Supabase source storage is unavailable. Check the source migration and deployment credentials."); }
}
async function sourceResult<T>(operation: () => PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  try { const result = await operation(); if (result.error) throw result.error; return result.data; }
  catch { throw new SourceStorageError(); }
}
export interface SourceRecord {
  id: string; item_id: string; provider: MediaSourceProviderId; provider_key: string; protocol: "file" | "https" | "r2";
  display_name: string; container: string | null; size: number | null; duration_seconds: number | null; overall_bit_rate: number | null;
  seekable: boolean | number; requires_opening: boolean | number; supports_range: boolean | number; available: boolean | number;
  fingerprint: string; probe_version: number; last_probed_at?: string | null; last_error?: string | null; created_at?: string; updated_at?: string;
}
export type SourceInput = Pick<SourceRecord, "id" | "item_id" | "provider" | "provider_key" | "protocol" | "display_name" | "fingerprint"> & Partial<SourceRecord>;
type SourcePatch = Pick<SourceRecord, "id"> & Partial<SourceRecord>;
export interface StreamRecord { id: string; source_id: string; stream_index: number; codec_type: string; codec_name: string; [key: string]: unknown }
export function probeStreamRecords(sourceId: string, streams: Array<{ index: number; codecType: string; codecName: string }>): StreamRecord[] {
  const aliases: Record<string, string> = { index: "stream_index", default: "disposition_default", forced: "disposition_forced", hearingImpaired: "disposition_hearing_impaired" };
  const columns = new Set("stream_index codec_type codec_name profile level bit_rate sample_rate channels channel_layout width height pixel_format frame_rate color_transfer language title disposition_default disposition_forced disposition_hearing_impaired bit_depth color_primaries color_space chroma_location field_order sample_aspect_ratio codec_tag is_attachment raw_disposition_json".split(" "));
  return streams.filter((stream) => ["video", "audio", "subtitle", "attachment", "data"].includes(stream.codecType)).map((stream) => {
    const fields = Object.fromEntries(Object.entries(stream).map(([key, value]) => [aliases[key] || key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`), value]).filter(([key]) => columns.has(String(key))));
    return { ...fields, id: `${sourceId}:probe:${stream.index}`, source_id: sourceId, stream_index: stream.index, codec_type: stream.codecType, codec_name: stream.codecName, is_attachment: stream.codecType === "attachment" };
  });
}
const sourceBooleans = ["seekable", "requires_opening", "supports_range", "available"] as const;
const streamBooleans = ["disposition_default", "disposition_forced", "disposition_hearing_impaired", "is_attachment"] as const;
function normalize<T extends object>(row: T, keys: readonly string[]) { const result = { ...row } as Record<string, unknown>; for (const key of keys) if (key in result) result[key] = Boolean(result[key]); return result; }
export async function upsertCloudSources(sources: SourcePatch[], streams: StreamRecord[] | null = null) {
  const { client, serverId } = catalogConnection();
  await sourceResult(() => client.rpc("novi_upsert_sources", { p_server_id: serverId, p_sources: sources.map((row) => normalize(row, sourceBooleans)), p_streams: streams?.map((row) => normalize(row, streamBooleans)) ?? null }));
  wakeBackgroundWork("tasks");
}
export async function cloudSourceRecords(filter: { id?: string; itemId?: string; provider?: string; providerKey?: string; available?: boolean }) {
  const { client, serverId } = catalogConnection();
  let query = client.from("novi_media_sources").select("*").eq("server_id", serverId);
  for (const [key, value] of Object.entries(filter)) if (value !== undefined) query = query.eq(({ itemId: "item_id", providerKey: "provider_key" } as Record<string, string>)[key] || key, value);
  return (await sourceResult(() => query.order("id"))) as SourceRecord[];
}
export async function sourceRecord(_database: D1Database | undefined, id: string, availableOnly = false): Promise<SourceRecord | null> {
  return (await cloudSourceRecords({ id, ...(availableOnly ? { available: true } : {}) }))[0] || null;
}
export async function sourceByProviderKey(_database: D1Database | undefined, provider: string, key: string, availableOnly = true) {
  return (await cloudSourceRecords({ provider, providerKey: key, ...(availableOnly ? { available: true } : {}) }))[0] || null;
}
export async function sourceStreamRecords(_database: D1Database | undefined, id: string): Promise<StreamRecord[]> {
  const { client, serverId } = catalogConnection();
  return await sourceResult(() => client.from("novi_media_streams").select("*").eq("server_id", serverId).eq("source_id", id).order("stream_index")) as StreamRecord[];
}
export async function updateSourceProbe(database: D1Database | undefined, id: string, facts: Partial<SourceRecord>, streams?: StreamRecord[]) {
  const row = await sourceRecord(database, id); if (!row) throw new SourceStorageError();
  await upsertCloudSources([{ ...facts, id: row.id, last_probed_at: new Date().toISOString() }], streams ?? null);
}
