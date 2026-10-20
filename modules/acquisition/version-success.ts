import { catalogConnection } from "../media-items/cloud-catalog.ts";
import { cloudSourcesEnabled } from "../media-sources/cloud-store.ts";
import type { DeviceProfile } from "../devices/types.ts";
import { readVersions } from "./version-store.ts";

export async function playbackDeviceKey(id: string, profile: DeviceProfile) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([id, profile])));
  return Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, "0")).join("");
}
async function local(database?: D1Database | null) {
  if (!database) throw new Error("Playback evidence storage unavailable");
  await database.prepare("CREATE TABLE IF NOT EXISTS playback_version_success(account_scope TEXT NOT NULL,item_key TEXT NOT NULL,device_key TEXT NOT NULL,hash TEXT NOT NULL,succeeded_at TEXT NOT NULL,PRIMARY KEY(account_scope,item_key,device_key,hash))").run();
  return database;
}
/** Optional ranking evidence: an outage must never prevent playback. */
export async function successfulVersions(database: D1Database | null | undefined, scope: string, item: string, device: string): Promise<string[]> {
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  try {
    if (cloudSourcesEnabled()) {
      const { client, serverId } = catalogConnection();
      const { data, error } = await client.from("novi_playback_version_success").select("hash").eq("server_id", serverId).eq("account_scope", scope).eq("item_key", item).eq("device_key", device).gte("succeeded_at", since).order("succeeded_at", { ascending: false }).limit(3);
      if (error) throw error;
      return (data ?? []).map(row => row.hash);
    }
    const db = await local(database);
    return (await db.prepare("SELECT hash FROM playback_version_success WHERE account_scope=? AND item_key=? AND device_key=? AND succeeded_at>=? ORDER BY succeeded_at DESC,hash LIMIT 3").bind(scope, item, device, since).all<{hash:string}>()).results.map(row => row.hash);
  } catch { return []; }
}
export async function saveVersionSuccess(database: D1Database | null | undefined, scope: string, item: string, device: string, hash: string) {
  if (!/^[a-f0-9]{40}$/.test(hash)) return;
  if (cloudSourcesEnabled()) {
    const { client, serverId } = catalogConnection();
    const { error } = await client.rpc("novi_record_playback_version_success", { p_server_id: serverId, p_scope: scope, p_item: item, p_device: device, p_hash: hash });
    if (error) throw error;
    return;
  }
  const db = await local(database);
  await readVersions(database, scope, item); // Ensure the local rejection table exists.
  await db.batch([
    db.prepare("INSERT INTO playback_version_success(account_scope,item_key,device_key,hash,succeeded_at) SELECT ?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM playback_versions WHERE account_scope=? AND item_key=? AND hash=? AND rejected=1) ON CONFLICT(account_scope,item_key,device_key,hash) DO UPDATE SET succeeded_at=excluded.succeeded_at").bind(scope, item, device, hash, new Date().toISOString(), scope, item, hash),
    db.prepare("DELETE FROM playback_version_success WHERE account_scope=? AND item_key=? AND device_key=? AND hash NOT IN (SELECT hash FROM playback_version_success WHERE account_scope=? AND item_key=? AND device_key=? ORDER BY succeeded_at DESC,hash LIMIT 3)").bind(scope, item, device, scope, item, device),
  ]);
}
