import { catalogConnection } from "../media-items/cloud-catalog.ts";
import type { DeviceProfile } from "../devices/types.ts";

export async function playbackDeviceKey(id: string, profile: DeviceProfile) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([id, profile])));
  return Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, "0")).join("");
}
/** Optional ranking evidence: an outage must never prevent playback. */
export async function successfulVersions(_database: D1Database | null | undefined, scope: string, item: string, device: string): Promise<string[]> {
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  try {
    const { client, serverId } = catalogConnection();
    const { data, error } = await client.from("novi_playback_version_success").select("hash").eq("server_id", serverId).eq("account_scope", scope).eq("item_key", item).eq("device_key", device).gte("succeeded_at", since).order("succeeded_at", { ascending: false }).limit(3);
    if (error) throw error;
    return (data ?? []).map(row => row.hash);
  } catch { return []; }
}
export async function saveVersionSuccess(_database: D1Database | null | undefined, scope: string, item: string, device: string, hash: string) {
  if (!/^[a-f0-9]{40}$/.test(hash)) return;
  const { client, serverId } = catalogConnection();
  const { error } = await client.rpc("novi_record_playback_version_success", { p_server_id: serverId, p_scope: scope, p_item: item, p_device: device, p_hash: hash });
  if (error) throw error;
}
