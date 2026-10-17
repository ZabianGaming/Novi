import { catalogConnection } from "../media-items/cloud-catalog.ts";
import { playbackResult, playbackRpc, PlaybackStorageError } from "../playback/cloud-session-store.ts";
import { deviceId } from "../domain/ids.ts";
import { normalizeDeviceProfile } from "./profiles.ts";
import type { RegisteredDevice } from "./types.ts";

export class DeviceRevokedError extends Error {
  readonly status = 403;
  readonly code = "device_revoked";
  constructor() { super("This device has been revoked. Register a new device to continue."); }
}
interface CloudDevice {
  id: string; user_id: string; name: string; client: string; client_version: string; platform: string | null; profile_json: unknown;
  profile_version: number; capability_hash: string | null; last_seen_at: string; last_lan_seen_at: string | null; last_public_seen_at: string | null;
  revoked_at: string | null; created_at: string; updated_at: string;
}
const stamp = (value: string | null) => value ? new Date(value).toISOString() : null;
function mapDevice(row: CloudDevice): RegisteredDevice {
  return { id: deviceId(row.id), userId: row.user_id, name: row.name, client: row.client, clientVersion: row.client_version, platform: row.platform,
    profile: normalizeDeviceProfile(row.profile_json, row.id, row.name, row.client), profileVersion: row.profile_version, capabilityHash: row.capability_hash,
    lastSeenAt: stamp(row.last_seen_at)!, lastLanSeenAt: stamp(row.last_lan_seen_at), lastPublicSeenAt: stamp(row.last_public_seen_at), revokedAt: stamp(row.revoked_at), createdAt: stamp(row.created_at)!, updatedAt: stamp(row.updated_at)! };
}
export async function registerCloudDevice(userId: string, device: Record<string, unknown>, connection: string) {
  const row = await playbackRpc<CloudDevice | null>("novi_register_device", { p_user_id: userId, p_device: device, p_connection: connection });
  if (!row) throw new DeviceRevokedError();
  return mapDevice(row);
}
export async function cloudDevices(userId?: string, id?: string) {
  try {
    const { client, serverId } = catalogConnection();
    let query = client.from("novi_devices").select("*").eq("server_id", serverId).is("revoked_at", null);
    if (userId !== undefined) query = query.eq("user_id", userId);
    if (id !== undefined) query = query.eq("id", deviceId(id));
    const rows: CloudDevice[] = [];
    for (let offset = 0; ; offset += 1000) {
      const page = await playbackResult(() => query.order("last_seen_at", { ascending: false }).order("user_id").order("id").range(offset, offset + 999)) as CloudDevice[];
      rows.push(...page);
      if (page.length < 1000) return rows.map(mapDevice);
    }
  } catch { throw new PlaybackStorageError(); }
}
