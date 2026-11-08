import { ensureNoviSchema } from "../persistence.ts";
import { getRuntimeBindings } from "../runtime.ts";
import { getSupabaseAuthConfiguration } from "../accounts/supabase-config.ts";

export type PublicPlaylistKind = "movie" | "series" | "community";
export interface PlaylistSummary { id: string; name: string; itemCount: number; containsItem: boolean; createdAt: string; updatedAt: string; isPublic?: boolean; isOwn?: boolean; description?: string; curated?: boolean; bannerUrl?: string; publicKind?: PublicPlaylistKind }
export interface PlaylistItem { mediaType: "movie" | "series"; mediaId: string; title: string; imageUrl: string | null; year: string | null; overview: string | null; addedAt: string }
export type PlaylistInput = Omit<PlaylistItem, "addedAt">;
export class PlaylistError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }

export function validateName(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 120) throw new PlaylistError(400, "Playlist names must contain 1–120 characters.");
  return value.trim();
}
export function validateIdentity(value: unknown): Pick<PlaylistItem, "mediaType" | "mediaId"> {
  const row = object(value);
  if ((row.mediaType !== "movie" && row.mediaType !== "series") || typeof row.mediaId !== "string" || !/^\d{1,15}$/.test(row.mediaId) || Number(row.mediaId) < 1) throw new PlaylistError(400, "A valid movie or series ID is required.");
  return { mediaType: row.mediaType, mediaId: String(Number(row.mediaId)) };
}
export function validateItem(value: unknown): PlaylistInput {
  const row = object(value); const identity = validateIdentity(row);
  if (typeof row.title !== "string" || !row.title.trim() || row.title.trim().length > 240) throw new PlaylistError(400, "A title of 1–240 characters is required.");
  if (row.year != null && (typeof row.year !== "string" || !/^\d{4}$/.test(row.year))) throw new PlaylistError(400, "Year must have four digits.");
  if (row.overview != null && (typeof row.overview !== "string" || row.overview.length > 4000)) throw new PlaylistError(400, "Overview must contain at most 4000 characters.");
  let imageUrl: string | null = null;
  if (row.imageUrl != null) {
    try { if (typeof row.imageUrl !== "string" || row.imageUrl.length > 2048) throw new Error(); const url = new URL(row.imageUrl); if (url.protocol !== "https:" || url.username || url.password) throw new Error(); imageUrl = url.toString(); }
    catch { throw new PlaylistError(400, "Artwork must use a valid HTTPS URL."); }
  }
  return { ...identity, title: row.title.trim(), imageUrl, year: row.year as string | null ?? null, overview: row.overview as string | null ?? null };
}
function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) throw new PlaylistError(400, "A JSON object is required."); return value as Record<string, unknown>; }
async function db(userId: string) { if (!userId) throw new PlaylistError(401, "Sign in to manage playlists."); const database = getRuntimeBindings().DB; if (!database) throw new PlaylistError(503, "Playlist storage is unavailable."); await ensureNoviSchema(database); return database; }
const summaryColumns = "p.id, p.name, p.is_public AS isPublic, p.created_at AS createdAt, p.updated_at AS updatedAt, (SELECT COUNT(*) FROM user_playlist_items i WHERE i.playlist_id=p.id) AS itemCount";
function summary(row: Omit<PlaylistSummary, "containsItem"> & { containsItem?: number | boolean }): PlaylistSummary { return { ...row, isPublic: Boolean(row.isPublic), itemCount: Number(row.itemCount), containsItem: Boolean(row.containsItem) }; }
export async function listPlaylists(userId: string, target?: Pick<PlaylistItem, "mediaType" | "mediaId">): Promise<PlaylistSummary[]> {
  if (!getSupabaseAuthConfiguration().testMode) return (await import("../accounts/personal-data-cloud.ts")).cloudListPlaylists(userId, target ? validateIdentity(target) : undefined);
  const database = await db(userId); const identity = target ? validateIdentity(target) : null;
  const result = await database.prepare(`SELECT ${summaryColumns}, EXISTS(SELECT 1 FROM user_playlist_items i WHERE i.playlist_id=p.id AND i.media_type=? AND i.media_id=?) AS containsItem FROM user_playlists p WHERE p.user_id=? ORDER BY p.updated_at DESC,p.id`).bind(identity?.mediaType ?? "", identity?.mediaId ?? "", userId).all<PlaylistSummary>();
  return result.results.map(summary);
}
export async function createPlaylist(userId: string, name: unknown): Promise<PlaylistSummary> {
  if (!getSupabaseAuthConfiguration().testMode) return (await import("../accounts/personal-data-cloud.ts")).cloudCreatePlaylist(userId, validateName(name));
  const validName = validateName(name); const database = await db(userId); const id = `playlist_${crypto.randomUUID()}`; const stamp = new Date().toISOString();
  await database.prepare("INSERT INTO user_playlists(id,user_id,name,created_at,updated_at) VALUES(?,?,?,?,?)").bind(id,userId,validName,stamp,stamp).run();
  return { id, name: validName, itemCount: 0, containsItem: false, createdAt: stamp, updatedAt: stamp };
}
export async function getPlaylist(userId: string, id: string): Promise<{ playlist: PlaylistSummary; items: PlaylistItem[] }> {
  if (!getSupabaseAuthConfiguration().testMode) return (await import("../accounts/personal-data-cloud.ts")).cloudGetPlaylist(userId, id);
  const database = await db(userId);
  const row = await database.prepare(`SELECT ${summaryColumns} FROM user_playlists p WHERE p.id=? AND p.user_id=?`).bind(id,userId).first<PlaylistSummary>();
  if (!row) throw new PlaylistError(404, "Playlist not found.");
  const items = await database.prepare("SELECT i.media_type AS mediaType,i.media_id AS mediaId,i.title,i.image_url AS imageUrl,i.year,i.overview,i.added_at AS addedAt FROM user_playlist_items i JOIN user_playlists p ON p.id=i.playlist_id WHERE p.id=? AND p.user_id=? ORDER BY i.added_at DESC,i.media_type,i.media_id").bind(id,userId).all<PlaylistItem>();
  return { playlist: summary(row), items: items.results };
}
export async function renamePlaylist(userId: string, id: string, name: unknown): Promise<PlaylistSummary> {
  if (!getSupabaseAuthConfiguration().testMode) return (await import("../accounts/personal-data-cloud.ts")).cloudRenamePlaylist(userId, id, validateName(name));
  const validName = validateName(name); const database = await db(userId);
  const result = await database.prepare("UPDATE user_playlists SET name=?,updated_at=? WHERE id=? AND user_id=?").bind(validName,new Date().toISOString(),id,userId).run();
  found(result.meta.changes); return (await getPlaylist(userId,id)).playlist;
}
export async function deletePlaylist(userId: string, id: string): Promise<void> {
  if (!getSupabaseAuthConfiguration().testMode) return (await import("../accounts/personal-data-cloud.ts")).cloudDeletePlaylist(userId, id);
  const database = await db(userId);
  const results = await database.batch([
    database.prepare("DELETE FROM user_playlist_items WHERE playlist_id IN (SELECT id FROM user_playlists WHERE id=? AND user_id=?)").bind(id,userId),
    database.prepare("DELETE FROM user_playlists WHERE id=? AND user_id=?").bind(id,userId),
  ]); found(results[1].meta.changes);
}
export async function addPlaylistItem(userId: string, id: string, value: unknown): Promise<void> {
  if (!getSupabaseAuthConfiguration().testMode) return (await import("../accounts/personal-data-cloud.ts")).cloudSetPlaylistItem(userId, id, validateItem(value), false);
  const item = validateItem(value); const database = await db(userId); const stamp = new Date().toISOString();
  const results = await database.batch([
    database.prepare("INSERT INTO user_playlist_items(playlist_id,media_type,media_id,title,image_url,year,overview,added_at) SELECT id,?,?,?,?,?,?,? FROM user_playlists WHERE id=? AND user_id=? ON CONFLICT(playlist_id,media_type,media_id) DO UPDATE SET title=excluded.title,image_url=excluded.image_url,year=excluded.year,overview=excluded.overview").bind(item.mediaType,item.mediaId,item.title,item.imageUrl,item.year,item.overview,stamp,id,userId),
    database.prepare("UPDATE user_playlists SET updated_at=? WHERE id=? AND user_id=?").bind(stamp,id,userId),
  ]); found(results[1].meta.changes);
}
export async function removePlaylistItem(userId: string, id: string, value: unknown): Promise<void> {
  if (!getSupabaseAuthConfiguration().testMode) return (await import("../accounts/personal-data-cloud.ts")).cloudSetPlaylistItem(userId, id, validateIdentity(value), true);
  const item = validateIdentity(value); const database = await db(userId);
  const results = await database.batch([
    database.prepare("DELETE FROM user_playlist_items WHERE playlist_id IN (SELECT id FROM user_playlists WHERE id=? AND user_id=?) AND media_type=? AND media_id=?").bind(id,userId,item.mediaType,item.mediaId),
    database.prepare("UPDATE user_playlists SET updated_at=? WHERE id=? AND user_id=?").bind(new Date().toISOString(),id,userId),
  ]); found(results[1].meta.changes);
}
function found(changes: number) { if (!changes) throw new PlaylistError(404, "Playlist not found."); }

export async function setPlaylistPublic(userId: string, id: string, value: unknown): Promise<PlaylistSummary> {
  if (typeof value !== "boolean") throw new PlaylistError(400, "Public visibility must be true or false.");
  if (!getSupabaseAuthConfiguration().testMode) return (await import("./public-cloud.ts")).cloudSetPublic(userId,id,value);
  const database = await db(userId);
  found((await database.prepare("UPDATE user_playlists SET is_public=?,updated_at=? WHERE id=? AND user_id=?").bind(Number(value),new Date().toISOString(),id,userId).run()).meta.changes);
  return (await getPlaylist(userId,id)).playlist;
}

export async function listCommunityPlaylists(userId: string): Promise<PlaylistSummary[]> {
  if (!getSupabaseAuthConfiguration().testMode) return (await import("./public-cloud.ts")).cloudPublicPlaylists(userId);
  const database = await db(userId);
  const rows = await database.prepare(`SELECT ${summaryColumns},p.user_id=? AS isOwn FROM user_playlists p WHERE p.is_public=1 ORDER BY p.updated_at DESC,p.id LIMIT 200`).bind(userId).all<PlaylistSummary>();
  return rows.results.map(row=>({...summary(row),isOwn:Boolean(row.isOwn)}));
}

export async function getCommunityPlaylist(userId: string, id: string): Promise<{playlist:PlaylistSummary;items:PlaylistItem[]}> {
  if (!getSupabaseAuthConfiguration().testMode) return (await import("./public-cloud.ts")).cloudPublicPlaylist(userId,id);
  const database = await db(userId);
  const row = await database.prepare(`SELECT ${summaryColumns},p.user_id=? AS isOwn FROM user_playlists p WHERE p.id=? AND p.is_public=1`).bind(userId,id).first<PlaylistSummary>();
  if (!row) throw new PlaylistError(404,"Public playlist not found.");
  const items = await database.prepare("SELECT media_type AS mediaType,media_id AS mediaId,title,image_url AS imageUrl,year,overview,added_at AS addedAt FROM user_playlist_items WHERE playlist_id=? ORDER BY added_at DESC,media_type,media_id").bind(id).all<PlaylistItem>();
  return {playlist:{...summary(row),isOwn:Boolean(row.isOwn)},items:items.results};
}

export async function importPlaylistItems(userId: string, values: PlaylistInput[], targetId?: string, name?: string): Promise<{playlist:PlaylistSummary;addedCount:number}> {
  if (values.length>500) throw new PlaylistError(400,"At most 500 titles can be added at once.");
  const items=values.map(validateItem); const validName=targetId ? null : validateName(name);
  if (!getSupabaseAuthConfiguration().testMode) return (await import("./public-cloud.ts")).cloudImportPlaylist(userId,items,targetId,validName);
  const database=await db(userId); const id=targetId ?? `playlist_${crypto.randomUUID()}`; const stamp=new Date().toISOString();
  if (targetId) await getPlaylist(userId,targetId);
  const results=await database.batch([
    ...(!targetId ? [database.prepare("INSERT INTO user_playlists(id,user_id,name,created_at,updated_at) VALUES(?,?,?,?,?)").bind(id,userId,validName,stamp,stamp)] : []),
    ...items.map((item,index)=>database.prepare("INSERT INTO user_playlist_items(playlist_id,media_type,media_id,title,image_url,year,overview,added_at) SELECT id,?,?,?,?,?,?,? FROM user_playlists WHERE id=? AND user_id=? ON CONFLICT(playlist_id,media_type,media_id) DO NOTHING").bind(item.mediaType,item.mediaId,item.title,item.imageUrl,item.year,item.overview,new Date(Date.parse(stamp)-index).toISOString(),id,userId)),
    database.prepare("UPDATE user_playlists SET updated_at=? WHERE id=? AND user_id=?").bind(stamp,id,userId),
  ]);
  found(results[results.length-1].meta.changes);
  return {playlist:(await getPlaylist(userId,id)).playlist,addedCount:results.slice(targetId?0:1,-1).reduce((n,r)=>n+r.meta.changes,0)};
}
