import { policyConnection } from "../settings/cloud-policy-store.ts";
import { versionAccountScope } from "./version-store.ts";
import type { Edition, SavedMediaSource, SavedMediaTarget, SavedMediaVersion } from "./saved-media-types.ts";

export class SavedMediaError extends Error {
  constructor(message: string, readonly status = 503, readonly missingMigration = false) { super(message); }
}
const columns = "id,media_type,tvdb_id,season,episode,edition,label,hash,file_path,file_size,torrent_id,file_id,updated_at";
export async function savedMediaConnection() {
  const account = await versionAccountScope();
  if (!account) throw new SavedMediaError("Configure TorBox before managing saved versions.");
  return { ...policyConnection(), account };
}
function storageError(error?: { code?: string } | null) {
  const missing = ["42P01", "PGRST205", "PGRST202"].includes(error?.code ?? "");
  return new SavedMediaError(missing ? "Saved versions need the database update. Ask the owner to review and apply migration 202611160002_saved_media_versions.sql." : "Saved versions are temporarily unavailable. Try again shortly.", 503, missing);
}

export async function listSavedMedia(target: SavedMediaTarget, id?: string) {
  const { client, serverId, account } = await savedMediaConnection();
  let query = client.from("novi_saved_media_versions").select(columns).eq("server_id", serverId).eq("account_scope", account)
    .eq("media_type", target.mediaType).eq("tvdb_id", target.tvdbId);
  if (target.mediaType === "movie") query = query.eq("season", 0).eq("episode", 0);
  else if (target.season != null && target.episode != null) query = query.eq("season", target.season).eq("episode", target.episode);
  if (id) query = query.eq("id", id);
  const [versions, preference] = await Promise.all([
    query.order("season").order("episode").order("updated_at", { ascending: false }).limit(501).abortSignal(AbortSignal.timeout(2500)),
    client.from("novi_saved_media_preferences").select("edition").eq("server_id", serverId).eq("account_scope", account)
      .eq("media_type", target.mediaType).eq("tvdb_id", target.tvdbId).abortSignal(AbortSignal.timeout(2500)).maybeSingle(),
  ]);
  if (versions.error || preference.error) throw storageError(versions.error ?? preference.error);
  return { versions: (versions.data ?? []).slice(0, 500) as SavedMediaVersion[], defaultEdition: (preference.data?.edition ?? null) as Edition | null, truncated: (versions.data?.length ?? 0) > 500 };
}

export async function saveMediaBatch(source: SavedMediaSource, versions: Array<Omit<SavedMediaVersion, "id" | "updated_at" | "hash">>, makeDefault: boolean) {
  const { client, serverId, account } = await savedMediaConnection();
  const { data, error } = await client.rpc("novi_save_media_versions", {
    p_server: serverId, p_account: account, p_source: source, p_versions: versions, p_default: makeDefault,
  });
  if (error) throw storageError(error);
  return Number(data);
}

export async function setSavedMediaDefault(target: SavedMediaTarget, edition: Edition | null) {
  const { client, serverId, account } = await savedMediaConnection();
  if (edition !== null) {
    const { data, error } = await client.from("novi_saved_media_versions").select("id").eq("server_id", serverId).eq("account_scope", account)
      .eq("media_type", target.mediaType).eq("tvdb_id", target.tvdbId).eq("edition", edition).limit(1);
    if (error) throw storageError(error);
    if (!data?.length) throw new SavedMediaError("Save a version of this edition first.", 409);
  }
  const table = client.from("novi_saved_media_preferences");
  const result = edition === null
    ? await table.delete().eq("server_id", serverId).eq("account_scope", account).eq("media_type", target.mediaType).eq("tvdb_id", target.tvdbId)
    : await table.upsert({ server_id: serverId, account_scope: account, media_type: target.mediaType, tvdb_id: target.tvdbId, edition }, { onConflict: "server_id,account_scope,media_type,tvdb_id" });
  if (result.error) throw storageError(result.error);
}

/** Removing a mapping never changes shared provider storage or another movie. */
export async function removeSavedMedia(target: SavedMediaTarget, id: string) {
  const { client, serverId, account } = await savedMediaConnection();
  const { error } = await client.from("novi_saved_media_versions").delete().eq("server_id", serverId).eq("account_scope", account)
    .eq("media_type", target.mediaType).eq("tvdb_id", target.tvdbId).eq("id", id);
  if (error) throw storageError(error);
}

export async function savedMediaPackMembers(hash: string) {
  const { client, serverId, account } = await savedMediaConnection();
  const { data, error, count } = await client.from("novi_saved_media_versions").select("media_type,tvdb_id,season,episode,label", { count: "exact" })
    .eq("server_id", serverId).eq("account_scope", account).eq("hash", hash).limit(100);
  if (error) throw storageError(error);
  return { members: data ?? [], total: count ?? 0 };
}

/** Inventory only torrents with active mappings; orphan source rows stay hidden. */
export async function listSavedMediaSources(page: number, query: string) {
  const { client, serverId, account } = await savedMediaConnection();
  let request = client.from("novi_saved_media_torrents")
    .select("hash,magnet,title,size,novi_saved_media_versions!inner(id)", { count: "exact" })
    .eq("server_id", serverId).eq("account_scope", account)
    .limit(1, { referencedTable: "novi_saved_media_versions" });
  if (query) request = request.ilike("title", `%${query.replace(/[\\%_]/g, "\\$&")}%`);
  const { data, count, error } = await request.order("title").order("hash").range(page * 25, page * 25 + 24).abortSignal(AbortSignal.timeout(5000));
  if (error) throw storageError(error);
  return { sources: (data ?? []).map(({ hash, magnet, title, size }) => ({ hash, magnet, title, size })), total: count ?? 0 };
}

export async function listSavedMediaSourceVersions(hash: string, page: number) {
  const { client, serverId, account } = await savedMediaConnection();
  const { data, count, error } = await client.from("novi_saved_media_versions").select(columns, { count: "exact" })
    .eq("server_id", serverId).eq("account_scope", account).eq("hash", hash)
    .order("media_type").order("tvdb_id").order("season").order("episode").order("id")
    .range(page * 50, page * 50 + 49).abortSignal(AbortSignal.timeout(5000));
  if (error) throw storageError(error);
  return { versions: data ?? [], total: count ?? 0 };
}

export async function editSavedMedia(target: SavedMediaTarget, id: string, label: string, edition: Edition) {
  const { client, serverId, account } = await savedMediaConnection();
  const { data, error } = await client.from("novi_saved_media_versions").update({ label, edition, updated_at: new Date().toISOString() })
    .eq("server_id", serverId).eq("account_scope", account).eq("media_type", target.mediaType).eq("tvdb_id", target.tvdbId).eq("id", id)
    .select("id").maybeSingle();
  if (error) throw storageError(error);
  if (!data) throw new SavedMediaError("This saved version no longer exists. Refresh the list.", 404);
}

/** Remove household mappings only, never provider downloads or AirLock policy. */
export async function removeSavedMediaSource(hash: string) {
  const { client, serverId, account } = await savedMediaConnection();
  const { error } = await client.from("novi_saved_media_versions").delete().eq("server_id", serverId).eq("account_scope", account).eq("hash", hash);
  if (error) throw storageError(error);
}
