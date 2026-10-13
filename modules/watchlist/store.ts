import { ensureNoviSchema } from "../persistence";
import { getRuntimeBindings } from "../runtime";
import { getSupabaseAuthConfiguration } from "../accounts/supabase-config.ts";

export type WatchlistMediaType = "movie" | "series" | "book";
export interface WatchlistItem { mediaType: WatchlistMediaType; mediaId: string; title: string; imageUrl: string | null; year: string | null; metadata: Record<string, unknown>; addedAt: string }

export async function listWatchlist(userId: string, mediaType?: WatchlistMediaType | null): Promise<WatchlistItem[]> {
  if (!getSupabaseAuthConfiguration().testMode) return (await import("../accounts/personal-data-cloud.ts")).cloudListWatchlist(userId, mediaType);
  const database = getRuntimeBindings().DB; if (!database) return []; await ensureNoviSchema(database);
  const statement = database.prepare(`SELECT media_type AS mediaType, media_id AS mediaId, title, image_url AS imageUrl, year, metadata_json AS metadataJson, added_at AS addedAt FROM user_watchlist WHERE user_id = ?${mediaType ? " AND media_type = ?" : ""} ORDER BY added_at DESC`);
  const result = await (mediaType ? statement.bind(userId, mediaType) : statement.bind(userId)).all<Record<string, unknown>>();
  return result.results.map((row) => ({ mediaType: row.mediaType as WatchlistMediaType, mediaId: String(row.mediaId), title: String(row.title), imageUrl: typeof row.imageUrl === "string" ? row.imageUrl : null, year: typeof row.year === "string" ? row.year : null, metadata: metadata(row.metadataJson), addedAt: String(row.addedAt) }));
}

export async function setWatchlistItem(userId: string, item: Omit<WatchlistItem, "addedAt">, starred: boolean) {
  if (!getSupabaseAuthConfiguration().testMode) return (await import("../accounts/personal-data-cloud.ts")).cloudSetWatchlist(userId, item, starred);
  const database = getRuntimeBindings().DB; if (!database) throw new Error("Watchlist storage is unavailable."); await ensureNoviSchema(database);
  if (!starred) { await database.prepare("DELETE FROM user_watchlist WHERE user_id = ? AND media_type = ? AND media_id = ?").bind(userId, item.mediaType, item.mediaId).run(); return; }
  await database.prepare("INSERT INTO user_watchlist (user_id, media_type, media_id, title, image_url, year, metadata_json, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, media_type, media_id) DO UPDATE SET title=excluded.title, image_url=excluded.image_url, year=excluded.year, metadata_json=excluded.metadata_json").bind(userId, item.mediaType, item.mediaId, item.title, item.imageUrl, item.year, JSON.stringify(item.metadata), new Date().toISOString()).run();
}

function metadata(value: unknown): Record<string, unknown> { try { const parsed = JSON.parse(typeof value === "string" ? value : "{}"); return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}; } catch { return {}; } }
