import { createSupabaseServerClient, getNoviUser } from "./supabase-server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProgressRecord } from "../playback/progress-record";
import type { WatchlistItem, WatchlistMediaType } from "../watchlist/store";
import type { PlaylistInput, PlaylistItem, PlaylistSummary } from "../playlists/store";

export class PersonalDataError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export async function clientFor(userId: string): Promise<SupabaseClient> {
  const client = await createSupabaseServerClient();
  if (!client) throw new PersonalDataError(503, "Personal data storage is not configured.");
  const actor = await getNoviUser(client);
  if (!actor) throw new PersonalDataError(401, "Sign in to access personal data.");
  if (actor.id !== userId) throw new PersonalDataError(409, "The signed-in account changed. Retry under the original account.");
  return client;
}
export function checked<T>({ data, error }: { data: T; error: { code?: string } | null }): T {
  if (error) throw new PersonalDataError(503, ["PGRST202", "PGRST205", "42P01", "42703"].includes(error.code || "") ? "Supabase personal-data tables or functions are not ready. Run the relevant SQL setup from supabase/migrations in the project's SQL Editor." : "Supabase personal-data storage is unavailable. Retry shortly.");
  return data;
}

export async function cloudListProgress(userId: string) {
  const client = await clientFor(userId);
  const rows = checked(await client.from("novi_playback_progress").select("record").eq("user_id", userId).order("watched_at", { ascending: false }).limit(500));
  return (rows || []).map((row) => ({ ...row.record, accountId: userId }));
}

export async function cloudReadProgress(userId: string, key: string) {
  const client = await clientFor(userId);
  const row = checked(await client.from("novi_playback_progress").select("record").eq("user_id", userId).eq("progress_key", key).maybeSingle());
  return row ? { ...row.record, accountId: userId } : undefined;
}
export async function cloudSaveProgress(userId: string, items: ProgressRecord[], removedKeys: string[] = []) {
  const client = await clientFor(userId);
  checked(await client.rpc("novi_save_progress", { items, removed_keys: removedKeys }));
}
export async function cloudListWatchlist(userId: string, mediaType?: WatchlistMediaType | null): Promise<WatchlistItem[]> {
  const client = await clientFor(userId);
  let query = client.from("novi_watchlist").select("record").eq("user_id", userId).order("added_at", { ascending: false });
  if (mediaType) query = query.eq("media_type", mediaType);
  return (checked(await query) || []).map((row) => row.record as WatchlistItem);
}
export async function cloudSetWatchlist(userId: string, item: Omit<WatchlistItem, "addedAt">, starred: boolean) {
  const client = await clientFor(userId);
  if (!starred) { checked(await client.from("novi_watchlist").delete().eq("user_id", userId).eq("media_type", item.mediaType).eq("media_id", item.mediaId)); return; }
  const addedAt = new Date().toISOString();
  checked(await client.from("novi_watchlist").upsert({ user_id: userId, media_type: item.mediaType, media_id: item.mediaId, record: { ...item, addedAt }, added_at: addedAt }, { onConflict: "user_id,media_type,media_id" }));
}
type CloudPlaylist = { id: string; name: string; created_at: string; updated_at: string; is_public?: boolean };
function summary(row: CloudPlaylist, items: Array<{ media_type: string; media_id: string }>, target?: Pick<PlaylistItem, "mediaType" | "mediaId">): PlaylistSummary {
  return { id: row.id, name: row.name, isPublic:Boolean(row.is_public), createdAt: row.created_at, updatedAt: row.updated_at, itemCount: items.length, containsItem: Boolean(target && items.some((item) => item.media_type === target.mediaType && item.media_id === target.mediaId)) };
}
export async function cloudListPlaylists(userId: string, target?: Pick<PlaylistItem, "mediaType" | "mediaId">): Promise<PlaylistSummary[]> {
  const client = await clientFor(userId);
  const rows = checked(await client.from("novi_playlists").select("id,name,is_public,created_at,updated_at,novi_playlist_items(media_type,media_id)").eq("user_id", userId).order("updated_at", { ascending: false }).order("id"));
  return (rows || []).map((row) => summary(row, row.novi_playlist_items || [], target));
}
export async function cloudCreatePlaylist(userId: string, name: string): Promise<PlaylistSummary> {
  const client = await clientFor(userId);
  const row = checked(await client.from("novi_playlists").insert({ id: `playlist_${crypto.randomUUID()}`, user_id: userId, name }).select("id,name,created_at,updated_at").single());
  if (!row) throw new PersonalDataError(503, "Supabase did not return the created playlist. Retry shortly.");
  return summary(row, []);
}
export async function cloudGetPlaylist(userId: string, id: string) {
  const client = await clientFor(userId);
  const row = checked(await client.from("novi_playlists").select("id,name,is_public,created_at,updated_at,novi_playlist_items(record,media_type,media_id)").eq("id", id).eq("user_id", userId).maybeSingle());
  if (!row) throw new PersonalDataError(404, "Playlist not found.");
  const items = (row.novi_playlist_items || []).map((item) => item.record as PlaylistItem).sort((a, b) => Date.parse(b.addedAt) - Date.parse(a.addedAt));
  return { playlist: summary(row, row.novi_playlist_items || []), items };
}
export async function cloudRenamePlaylist(userId: string, id: string, name: string) {
  const client = await clientFor(userId);
  const row = checked(await client.from("novi_playlists").update({ name, updated_at: new Date().toISOString() }).eq("id", id).eq("user_id", userId).select("id").maybeSingle());
  if (!row) throw new PersonalDataError(404, "Playlist not found.");
  return (await cloudGetPlaylist(userId, id)).playlist;
}
export async function cloudDeletePlaylist(userId: string, id: string) {
  const client = await clientFor(userId);
  const rows = checked(await client.from("novi_playlists").delete().eq("id", id).eq("user_id", userId).select("id"));
  if (!rows?.length) throw new PersonalDataError(404, "Playlist not found.");
}
export async function cloudSetPlaylistItem(userId: string, id: string, item: PlaylistInput | Pick<PlaylistItem, "mediaType" | "mediaId">, remove: boolean) {
  const client = await clientFor(userId);
  const found = checked(await client.rpc("novi_set_playlist_item", { p_playlist_id: id, p_item: item, p_remove: remove }));
  if (!found) throw new PersonalDataError(404, "Playlist not found.");
}
