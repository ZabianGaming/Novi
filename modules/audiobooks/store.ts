import { getSupabaseAuthConfiguration } from "../accounts/supabase-config.ts";
import { ensureNoviSchema } from "../persistence.ts";
import { getRuntimeBindings } from "../runtime.ts";
import { registerAudiobookPlaybackSource } from "../media-sources/transient-registration.ts";

export interface AudiobookAsset { id: string; itemId: string; bookId: string; fileName: string; chapterIndex: number; chapterTitle: string; durationSeconds: number | null; state: string; streamHref: string; embeddedChapters: Array<{ id: number; start: number; end: number; title: string | null }> }
export interface ListeningProgress { resumeGeneration?:number;bookId: string; title: string; author: string; coverUrl: string | null; assetId: string | null; chapterIndex: number; positionSeconds: number; totalPositionSeconds: number; durationSeconds: number; playbackRate: number; completed: boolean; updatedAt: string }

export async function listBookAssets(bookId: string, bookTitle = bookId): Promise<AudiobookAsset[]> {
  const database = getRuntimeBindings().DB; if (!database) return []; await ensureNoviSchema(database);
  const result = await database.prepare("SELECT id, book_id AS bookId, file_name AS fileName, chapter_index AS chapterIndex, chapter_title AS chapterTitle, chapters_json AS chaptersJson, duration_seconds AS durationSeconds, state FROM audiobook_assets WHERE book_id = ? ORDER BY chapter_index ASC").bind(bookId).all<Record<string, unknown>>();
  const assets = result.results.map((row) => ({ ...row, itemId: "", chapterIndex: Number(row.chapterIndex), durationSeconds: row.durationSeconds === null ? null : Number(row.durationSeconds), embeddedChapters: parseChapters(row.chaptersJson), streamHref: `/api/v1/library/assets/${row.id}/stream` } as AudiobookAsset));
  for (const asset of assets.filter((entry) => entry.state === "stored")) asset.itemId = await registerAudiobookPlaybackSource(database, { bookId, title: bookTitle, assetId: asset.id, fileName: asset.fileName, chapterIndex: asset.chapterIndex, chapterTitle: asset.chapterTitle, durationSeconds: asset.durationSeconds });
  return assets;
}

export async function listFollows(userId: string) {
  if (!getSupabaseAuthConfiguration().testMode) return (await import("./cloud-store.ts")).listCloudFollows(userId);
  const database = getRuntimeBindings().DB; if (!database) return []; await ensureNoviSchema(database);
  const result = await database.prepare("SELECT author_id AS authorId, author_name AS authorName, followed_at AS followedAt FROM audiobook_follows WHERE user_id = ? ORDER BY followed_at DESC").bind(userId).all(); return result.results;
}

export async function setFollow(userId: string, authorId: string, authorName: string, followed: boolean) {
  if (!getSupabaseAuthConfiguration().testMode) return (await import("./cloud-store.ts")).setCloudFollow(userId, authorId, authorName, followed);
  const database = getRuntimeBindings().DB; if (!database) throw new Error("Audiobook storage is unavailable."); await ensureNoviSchema(database);
  if (followed) await database.prepare("INSERT INTO audiobook_follows (user_id, author_id, author_name, followed_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, author_id) DO UPDATE SET author_name = excluded.author_name").bind(userId, authorId, authorName, new Date().toISOString()).run();
  else await database.prepare("DELETE FROM audiobook_follows WHERE user_id = ? AND author_id = ?").bind(userId, authorId).run();
}

export async function listProgress(userId: string, bookId?: string | null): Promise<ListeningProgress[]> {
  if (!getSupabaseAuthConfiguration().testMode) return (await import("./cloud-store.ts")).listCloudListeningProgress(userId, bookId);
  const database = getRuntimeBindings().DB; if (!database) return []; await ensureNoviSchema(database);
  const where = bookId ? " AND book_id = ?" : ""; const statement = database.prepare(`SELECT book_id AS bookId, title, author, cover_url AS coverUrl, asset_id AS assetId, chapter_index AS chapterIndex, position_seconds AS positionSeconds, total_position_seconds AS totalPositionSeconds, duration_seconds AS durationSeconds, playback_rate AS playbackRate, completed, updated_at AS updatedAt FROM audiobook_progress WHERE user_id = ?${where} ORDER BY updated_at DESC LIMIT 200`);
  const result = await (bookId ? statement.bind(userId, bookId) : statement.bind(userId)).all<Record<string, unknown>>();
  return result.results.map((row) => ({ ...row, chapterIndex: Number(row.chapterIndex), positionSeconds: Number(row.positionSeconds), totalPositionSeconds: Number(row.totalPositionSeconds), durationSeconds: Number(row.durationSeconds), playbackRate: Number(row.playbackRate), completed: row.completed === 1 } as ListeningProgress));
}

export async function saveProgress(userId: string, value: unknown) {
  const item = validProgress(value); if (!item) throw Object.assign(new Error("The listening progress record is invalid."), {status:400});
  const incoming = value as Record<string, unknown>;
  if(incoming.resumeGeneration!==undefined&&(!Number.isSafeInteger(incoming.resumeGeneration)||Number(incoming.resumeGeneration)<0))throw Object.assign(new Error("Invalid resume generation."),{status:400});
  if (incoming.updatedAt != null && (typeof incoming.updatedAt !== "string" || !Number.isFinite(Date.parse(incoming.updatedAt)))) throw Object.assign(new Error("The listening progress timestamp is invalid."), {status:400});
  const updatedAt = typeof incoming.updatedAt === "string" ? new Date(incoming.updatedAt).toISOString() : new Date().toISOString();
  if (!getSupabaseAuthConfiguration().testMode) return (await import("./cloud-store.ts")).saveCloudListeningProgress(userId, {...item, assetId:null, updatedAt,...(incoming.resumeGeneration!==undefined?{resumeGeneration:Number(incoming.resumeGeneration)}:{})});
  const database = getRuntimeBindings().DB; if (!database) throw new Error("Audiobook storage is unavailable."); await ensureNoviSchema(database); const now = updatedAt;
  await database.prepare("INSERT INTO audiobook_progress (user_id, book_id, title, author, cover_url, asset_id, chapter_index, position_seconds, total_position_seconds, duration_seconds, playback_rate, completed, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, book_id) DO UPDATE SET title=excluded.title, author=excluded.author, cover_url=excluded.cover_url, asset_id=excluded.asset_id, chapter_index=excluded.chapter_index, position_seconds=excluded.position_seconds, total_position_seconds=excluded.total_position_seconds, duration_seconds=excluded.duration_seconds, playback_rate=excluded.playback_rate, completed=excluded.completed, updated_at=excluded.updated_at WHERE excluded.updated_at >= audiobook_progress.updated_at")
    .bind(userId, item.bookId, item.title, item.author, item.coverUrl, item.assetId, item.chapterIndex, item.positionSeconds, item.totalPositionSeconds, item.durationSeconds, item.playbackRate, item.completed ? 1 : 0, now).run();
  return { ...item, updatedAt: now };
}

export async function listBookmarks(userId: string, bookId: string) { if (!getSupabaseAuthConfiguration().testMode) return (await import("./cloud-store.ts")).listCloudBookmarks(userId, bookId); const database = getRuntimeBindings().DB; if (!database) return []; await ensureNoviSchema(database); return (await database.prepare("SELECT id, chapter_index AS chapterIndex, position_seconds AS positionSeconds, note, created_at AS createdAt FROM audiobook_bookmarks WHERE user_id = ? AND book_id = ? ORDER BY chapter_index, position_seconds").bind(userId, bookId).all()).results; }
export async function addBookmark(userId: string, bookId: string, chapterIndex: number, positionSeconds: number, note: string) { if (!getSupabaseAuthConfiguration().testMode) return (await import("./cloud-store.ts")).addCloudBookmark(userId, bookId, chapterIndex, positionSeconds, note); const database = getRuntimeBindings().DB; if (!database) throw new Error("Audiobook storage is unavailable."); await ensureNoviSchema(database); const id = crypto.randomUUID(); await database.prepare("INSERT INTO audiobook_bookmarks (id, user_id, book_id, chapter_index, position_seconds, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(id, userId, bookId, chapterIndex, positionSeconds, note.slice(0, 500), new Date().toISOString()).run(); return id; }

function validProgress(value: unknown) { const row = value && typeof value === "object" ? value as Record<string, unknown> : {}; const bookId = text(row.bookId, 40); const title = text(row.title, 240); const author = text(row.author, 240); const chapterIndex = integer(row.chapterIndex); const positionSeconds = number(row.positionSeconds); const totalPositionSeconds = number(row.totalPositionSeconds); const durationSeconds = number(row.durationSeconds); const playbackRate = number(row.playbackRate); if (!bookId || !/^OL\d+W$/i.test(bookId) || !title || !author || chapterIndex === null || positionSeconds === null || totalPositionSeconds === null || durationSeconds === null || playbackRate === null || playbackRate < .5 || playbackRate > 2) return null; return { bookId: bookId.toUpperCase(), title, author, coverUrl: https(row.coverUrl), assetId: typeof row.assetId === "string" && /^[a-f0-9-]{36}$/i.test(row.assetId) ? row.assetId : null, chapterIndex, positionSeconds, totalPositionSeconds, durationSeconds, playbackRate, completed: row.completed === true }; }
function text(value: unknown, max: number) { return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null; }
function number(value: unknown) { return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null; }
function integer(value: unknown) { return Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : null; }
function https(value: unknown) { if (typeof value !== "string") return null; try { const url = new URL(value); return url.protocol === "https:" ? url.toString() : null; } catch { return null; } }
function parseChapters(value: unknown) { try { const items = JSON.parse(typeof value === "string" ? value : "[]"); return Array.isArray(items) ? items.filter((item) => item && typeof item === "object" && Number.isFinite(item.start) && Number.isFinite(item.end)).map((item) => ({ id: Number(item.id) || 0, start: Number(item.start), end: Number(item.end), title: typeof item.title === "string" ? item.title : null })) : []; } catch { return []; } }
