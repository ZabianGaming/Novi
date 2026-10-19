import { Buffer } from "node:buffer";
import { checked, clientFor } from "../accounts/personal-data-cloud";

export interface ViewingRecord {
  viewingId: string; mediaKey: string; mediaType: "movie" | "series" | "book"; mediaId: string;
  metadata: { name: string; year?: string | null; seasonNumber?: number | null; episodeNumber?: number | null; episodeName?: string | null; author?: string | null };
  origin: "playback" | "manual"; firstObservedAt: string; lastObservedAt: string; completed: boolean;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const keys = ["viewingId", "mediaKey", "mediaType", "mediaId", "metadata", "origin", "firstObservedAt", "lastObservedAt", "completed"];
export function validViewingRecord(value: unknown): value is ViewingRecord {
  if (!value || typeof value !== "object") return false;
  const item = value as ViewingRecord;
  if (Object.keys(item).length !== keys.length || !keys.every(key => key in item) || typeof item.viewingId !== "string" || !uuid.test(item.viewingId)
    || !["playback", "manual"].includes(item.origin) || typeof item.completed !== "boolean" || typeof item.mediaKey !== "string" || item.mediaKey.length > 100
    || typeof item.mediaId !== "string" || !item.metadata || typeof item.metadata !== "object") return false;
  const meta = item.metadata;
  if (Object.keys(meta).some(key => !["name", "year", "seasonNumber", "episodeNumber", "episodeName", "author"].includes(key))
    || typeof meta.name !== "string" || !meta.name.trim() || meta.name.length > 240) return false;
  for (const field of ["year", "episodeName", "author"] as const) if (meta[field] != null && (typeof meta[field] !== "string" || meta[field].length > 240)) return false;
  for (const field of ["seasonNumber", "episodeNumber"] as const) if (meta[field] != null && (!Number.isSafeInteger(meta[field]) || meta[field]! < 0)) return false;
  const expected = item.mediaType === "book" && /^OL\d+W$/.test(item.mediaId) ? `book:${item.mediaId}`
    : /^\d{1,15}$/.test(item.mediaId) && Number(item.mediaId) > 0 && String(Number(item.mediaId)) === item.mediaId
      ? item.mediaType === "movie" ? `movie:${item.mediaId}` : item.mediaType === "series" && meta.seasonNumber != null && meta.episodeNumber != null ? `series:${item.mediaId}:s${meta.seasonNumber}:e${meta.episodeNumber}` : null : null;
  return item.mediaKey === expected && (item.origin !== "manual" || item.completed && item.firstObservedAt === item.lastObservedAt)
    && typeof item.firstObservedAt === "string" && typeof item.lastObservedAt === "string"
    && Number.isFinite(Date.parse(item.firstObservedAt)) && Number.isFinite(Date.parse(item.lastObservedAt))
    && Date.parse(item.firstObservedAt) <= Date.parse(item.lastObservedAt) && Date.parse(item.lastObservedAt) <= Date.now() + 300_000;
}

export function decodeHistoryCursor(cursor: string | null) {
  if (!cursor) return null;
  if (cursor.length > 300 || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw new TypeError("Invalid history cursor.");
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (Object.keys(value).length !== 2 || typeof value.at !== "string" || !Number.isFinite(Date.parse(value.at)) || typeof value.id !== "string" || !uuid.test(value.id)) throw new Error();
    return { at: value.at as string, id: value.id as string };
  } catch { throw new TypeError("Invalid history cursor."); }
}
interface HistoryRow { viewing_id: string; media_key: string; media_type: ViewingRecord["mediaType"]; media_id: string; metadata: ViewingRecord["metadata"]; origin: ViewingRecord["origin"]; first_observed_at: string; last_observed_at: string; completed: boolean }
export async function listViewingHistory(userId: string, limit: number, cursor: ReturnType<typeof decodeHistoryCursor>, key: string | null = null) {
  const client = await clientFor(userId);
  const rows = (checked(await client.rpc("novi_viewing_history_page", { p_limit: limit + 1, p_before_at: cursor?.at ?? null, p_before_id: cursor?.id ?? null, p_media_key: key })) || []) as HistoryRow[];
  const selected = rows.slice(0, limit), last = selected.at(-1);
  return { userId, items: selected.map(row => ({ viewingId: row.viewing_id, mediaKey: row.media_key, mediaType: row.media_type, mediaId: row.media_id, metadata: row.metadata,
    origin: row.origin, firstObservedAt: row.first_observed_at, lastObservedAt: row.last_observed_at, completed: row.completed, watchTimeStatus: "not_loaded" as const })),
    nextCursor: rows.length > limit && last ? Buffer.from(JSON.stringify({ at: last.last_observed_at, id: last.viewing_id })).toString("base64url") : null };
}
export async function saveViewingHistory(userId: string, items: ViewingRecord[]) {
  const client = await clientFor(userId); checked(await client.rpc("novi_record_viewings", { p_items: items }));
}
