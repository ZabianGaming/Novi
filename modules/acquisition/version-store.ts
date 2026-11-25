import { catalogConnection } from "../media-items/cloud-catalog.ts";
import { cloudSourcesEnabled } from "../media-sources/cloud-store.ts";
import type { NormalizedIndexerResult } from "../indexers/types";

export type VersionCandidate = NormalizedIndexerResult & { selectionKey?: string; torrentId?: number; fileId?: number; fileName?: string };
interface SavedVersion { hash: string; candidate: VersionCandidate; rejected: boolean; updatedAt: string }
export class VersionStorageError extends Error {
  readonly status = 503;
  readonly code = "version_storage_unavailable";
  constructor() { super("Saved playback versions are unavailable. Check the playback versions migration and retry."); }
}
export function versionItemKey(input: { tvdbId: number; mediaType: string; season?: number | null; episode?: number | null }) {
  if (!Number.isSafeInteger(input.tvdbId) || input.tvdbId < 1) return null;
  return input.mediaType === "movie" ? `item_movie_tvdb_${input.tvdbId}` : Number.isInteger(input.season) && Number.isInteger(input.episode) ? `item_series_tvdb_${input.tvdbId}_s${input.season}_e${input.episode}` : null;
}
export async function versionAccountScope() {
  const key = process.env.TORBOX_API_KEY?.trim();
  if (!key) return null;
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}
async function local(database?: D1Database | null) {
  if (!database) throw new VersionStorageError();
  await database.prepare("CREATE TABLE IF NOT EXISTS playback_versions (account_scope TEXT NOT NULL,item_key TEXT NOT NULL,hash TEXT NOT NULL,candidate TEXT NOT NULL,rejected INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL, PRIMARY KEY(account_scope,item_key,hash))").run();
  return database;
}
export async function readVersions(database: D1Database | null | undefined, scope: string, item: string): Promise<SavedVersion[]> {
  try {
    if (cloudSourcesEnabled()) {
      const { client, serverId } = catalogConnection();
      const { data, error } = await client.from("novi_playback_versions").select("hash,candidate,rejected,updated_at").eq("server_id", serverId).eq("account_scope", scope).eq("item_key", item);
      if (error) throw error;
      return (data ?? []).map(row => ({ hash: row.hash, candidate: row.candidate, rejected: row.rejected, updatedAt: row.updated_at }));
    }
    const db = await local(database);
    const { results } = await db.prepare("SELECT hash,candidate,rejected,updated_at FROM playback_versions WHERE account_scope=? AND item_key=?").bind(scope, item).all<{ hash: string; candidate: string; rejected: number; updated_at: string }>();
    return results.map(row => ({ hash: row.hash, candidate: JSON.parse(row.candidate), rejected: Boolean(row.rejected), updatedAt: row.updated_at }));
  } catch { throw new VersionStorageError(); }
}
/** Household-wide rejected copies for Settings maintenance, newest first. */
export async function readRejectedVersions(database: D1Database | null | undefined, scope: string, limit = 200): Promise<Array<SavedVersion & { item: string }>> {
  try {
    if (cloudSourcesEnabled()) {
      const { client, serverId } = catalogConnection();
      const { data, error } = await client.from("novi_playback_versions").select("item_key,hash,candidate,rejected,updated_at").eq("server_id", serverId).eq("account_scope", scope).eq("rejected", true).order("updated_at", { ascending: false }).limit(limit);
      if (error) throw error;
      return (data ?? []).map(row => ({ item: row.item_key, hash: row.hash, candidate: row.candidate, rejected: true, updatedAt: row.updated_at }));
    }
    const db = await local(database);
    const { results } = await db.prepare("SELECT item_key,hash,candidate,updated_at FROM playback_versions WHERE account_scope=? AND rejected=1 ORDER BY updated_at DESC LIMIT ?").bind(scope, limit).all<{ item_key: string; hash: string; candidate: string; updated_at: string }>();
    return results.map(row => ({ item: row.item_key, hash: row.hash, candidate: JSON.parse(row.candidate), rejected: true, updatedAt: row.updated_at }));
  } catch { throw new VersionStorageError(); }
}
/** Inverse of versionItemKey. */
export function parseVersionItemKey(item: string): { tvdbId: number; mediaType: "movie" | "series"; season?: number; episode?: number } | null {
  const movie = /^item_movie_tvdb_(\d+)$/.exec(item);
  if (movie) return { tvdbId: Number(movie[1]), mediaType: "movie" };
  const episode = /^item_series_tvdb_(\d+)_s(\d+)_e(\d+)$/.exec(item);
  return episode ? { tvdbId: Number(episode[1]), mediaType: "series", season: Number(episode[2]), episode: Number(episode[3]) } : null;
}
/** Store only hash + release metadata. Never persist indexer credentials or signed URLs. */
export async function saveVersions(database: D1Database | null | undefined, scope: string, item: string, versions: Array<{ hash: string; candidate: VersionCandidate }>, reject?: string, selectionKey?: string) {
  const candidates = versions.slice(0, 3).map(({ hash, candidate }) => ({ hash, candidate: {
    providerId: candidate.providerId, providerName: candidate.providerName, protocol: candidate.protocol, resultId: hash,
    title: candidate.title, size: candidate.size, categories: candidate.categories, seeders: candidate.seeders, peers: candidate.peers, grabs: candidate.grabs, publishedAt: candidate.publishedAt,
    ...(candidate.languageTags?.length ? { languageTags: candidate.languageTags } : {}),
    ...(selectionKey ? { selectionKey } : {}),
    ...(Number.isSafeInteger(candidate.torrentId) ? { torrentId: candidate.torrentId, fileId: candidate.fileId } : {}),
    // Cache-verified backups have a file but no TorBox torrent until playback adds one.
    ...(typeof candidate.fileName === "string" ? { fileName: candidate.fileName.slice(0, 500) } : {}),
  } }));
  try {
    if (cloudSourcesEnabled()) {
      const { client, serverId } = catalogConnection();
      const { error } = await client.rpc("novi_save_playback_versions", { p_server_id: serverId, p_scope: scope, p_item: item, p_versions: candidates, p_reject: reject ?? null });
      if (error) throw error;
      return;
    }
    const db = await local(database), stamp = new Date().toISOString();
    const statements = candidates.map(row => db.prepare("INSERT INTO playback_versions(account_scope,item_key,hash,candidate,rejected,updated_at) VALUES (?,?,?,?,0,?) ON CONFLICT(account_scope,item_key,hash) DO UPDATE SET candidate=excluded.candidate,updated_at=excluded.updated_at WHERE playback_versions.rejected=0").bind(scope, item, row.hash, JSON.stringify(row.candidate), stamp));
    if (candidates.length) statements.unshift(db.prepare(`DELETE FROM playback_versions WHERE account_scope=? AND item_key=? AND rejected=0 AND hash NOT IN (${candidates.map(() => "?").join(",")})`).bind(scope, item, ...candidates.map(row => row.hash)));
    if (reject) statements.push(db.prepare("INSERT INTO playback_versions(account_scope,item_key,hash,candidate,rejected,updated_at) VALUES (?,?,?,'{}',1,?) ON CONFLICT(account_scope,item_key,hash) DO UPDATE SET rejected=1,updated_at=excluded.updated_at").bind(scope, item, reject, stamp));
    statements.push(db.prepare("DELETE FROM playback_versions WHERE account_scope=? AND item_key=? AND rejected=0 AND hash NOT IN (SELECT hash FROM playback_versions WHERE account_scope=? AND item_key=? AND rejected=0 ORDER BY updated_at DESC,hash LIMIT 3)").bind(scope, item, scope, item));
    await db.batch(statements);
  } catch { throw new VersionStorageError(); }
}

/** Remove rejection tombstones, leaving discovery to revalidate restored copies. */
export async function restoreVersions(database: D1Database | null | undefined, scope: string, item: string, hash: string | null) {
  if (hash !== null && !/^[a-f0-9]{40}$/.test(hash)) throw new TypeError("Invalid version hash");
  try {
    if (cloudSourcesEnabled()) {
      const { client, serverId } = catalogConnection();
      const { error } = await client.rpc("novi_restore_playback_versions", { p_server_id: serverId, p_scope: scope, p_item: item, p_hash: hash });
      if (error) throw error;
      return;
    }
    const db = await local(database);
    // Success storage is optional, but clear prior promotions for restored copies.
    await db.prepare("CREATE TABLE IF NOT EXISTS playback_version_success(account_scope TEXT NOT NULL,item_key TEXT NOT NULL,device_key TEXT NOT NULL,hash TEXT NOT NULL,succeeded_at TEXT NOT NULL,PRIMARY KEY(account_scope,item_key,device_key,hash))").run();
    const args = hash ? [scope, item, hash] : [scope, item];
    await db.batch([
      db.prepare(`DELETE FROM playback_version_success WHERE account_scope=? AND item_key=? AND hash IN (SELECT hash FROM playback_versions WHERE account_scope=? AND item_key=? AND rejected=1${hash ? " AND hash=?" : ""})`).bind(scope, item, ...args),
      db.prepare(`DELETE FROM playback_versions WHERE account_scope=? AND item_key=? AND rejected=1${hash ? " AND hash=?" : ""}`).bind(...args),
    ]);
  } catch { throw new VersionStorageError(); }
}
