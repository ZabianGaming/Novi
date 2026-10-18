import { ensureNoviSchema } from "../persistence.ts";
import { deviceId } from "../domain/ids.ts";
import { normalizeDeviceProfile } from "./profiles.ts";
import type { RegisteredDevice } from "./types.ts";
import { PlaybackStorageError, cloudPlaybackEnabled, playbackRpc } from "../playback/cloud-session-store.ts";
import { cloudDevices, registerCloudDevice } from "./cloud-store.ts";
export { DeviceRevokedError } from "./cloud-store.ts";

export interface DeviceRegistrationInput { id: string; name: string; client: string; clientVersion: string; platform?: string; profile?: unknown }

export async function registerDevice(database: D1Database | undefined, userId: string, input: DeviceRegistrationInput, connection: "lan" | "public" | "unknown" = "unknown"): Promise<RegisteredDevice> {
  const id = deviceId(input.id); const name = input.name.trim().slice(0, 80); const client = input.client.trim().slice(0, 80); const clientVersion = input.clientVersion.trim().slice(0, 40);
  if (!name || !client || !clientVersion) throw new TypeError("Device name, client, and version are required.");
  const profile = normalizeDeviceProfile(input.profile, id, name, client); const profileJson = JSON.stringify(profile); const capabilityHash = await digest(profileJson); const stamp = new Date().toISOString(); const platform = input.platform?.trim().slice(0, 80) || null;
  if (cloudPlaybackEnabled()) return registerCloudDevice(userId, { id, name, client, client_version: clientVersion, platform, profile_json: profile, profile_version: profile.profileVersion, capability_hash: capabilityHash }, connection);
  if (!database) throw new PlaybackStorageError();
  await ensureNoviSchema(database);
  await database.prepare(`INSERT INTO devices (id, user_id, name, client, client_version, platform, profile_json, profile_version, capability_hash, last_seen_at, last_lan_seen_at, last_public_seen_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, id) DO UPDATE SET name=excluded.name, client=excluded.client, client_version=excluded.client_version, platform=excluded.platform, profile_json=excluded.profile_json, profile_version=excluded.profile_version, capability_hash=excluded.capability_hash, last_seen_at=excluded.last_seen_at, last_lan_seen_at=coalesce(excluded.last_lan_seen_at,devices.last_lan_seen_at), last_public_seen_at=coalesce(excluded.last_public_seen_at,devices.last_public_seen_at), revoked_at=NULL, updated_at=excluded.updated_at`)
    .bind(id, userId, name, client, clientVersion, platform, profileJson, profile.profileVersion, capabilityHash, stamp, connection === "lan" ? stamp : null, connection === "public" ? stamp : null, stamp, stamp).run();
  return (await getDevice(database, userId, id))!;
}

export async function getDevice(database: D1Database | undefined, userId: string, id: string): Promise<RegisteredDevice | null> {
  if (cloudPlaybackEnabled()) return (await cloudDevices(userId, id))[0] || null;
  if (!database) throw new PlaybackStorageError();
  await ensureNoviSchema(database);
  const row = await database.prepare("SELECT id, user_id AS userId, name, client, client_version AS clientVersion, platform, profile_json AS profileJson, profile_version AS profileVersion, capability_hash AS capabilityHash, last_seen_at AS lastSeenAt, last_lan_seen_at AS lastLanSeenAt, last_public_seen_at AS lastPublicSeenAt, revoked_at AS revokedAt, created_at AS createdAt, updated_at AS updatedAt FROM devices WHERE user_id = ? AND id = ? AND revoked_at IS NULL").bind(userId, deviceId(id)).first<Omit<RegisteredDevice, "id" | "profile"> & { id: string; profileJson: string }>();
  return row ? { ...row, id: deviceId(row.id), profile: normalizeDeviceProfile(JSON.parse(row.profileJson), row.id, row.name, row.client) } : null;
}

export async function listDevices(database: D1Database | undefined, userId?: string): Promise<RegisteredDevice[]> {
  if (cloudPlaybackEnabled()) return cloudDevices(userId);
  if (!database) throw new PlaybackStorageError();
  await ensureNoviSchema(database);
  const rows = (await database.prepare(`SELECT id,user_id AS userId FROM devices WHERE revoked_at IS NULL${userId !== undefined ? " AND user_id=?" : ""} ORDER BY last_seen_at DESC`).bind(...(userId !== undefined ? [userId] : [])).all<{ id: string; userId: string }>()).results;
  const devices = await Promise.all(rows.map((row) => getDevice(database, row.userId, row.id)));
  return devices.filter((device): device is RegisteredDevice => device !== null);
}

export async function revokeDevice(database: D1Database | undefined, userId: string, id: string): Promise<boolean> {
  if (cloudPlaybackEnabled()) return playbackRpc<boolean>("novi_revoke_device", { p_user_id: userId, p_device_id: deviceId(id) });
  if (!database) throw new PlaybackStorageError();
  await ensureNoviSchema(database);
  const stamp = new Date().toISOString();
  const results = await database.batch([
    database.prepare("UPDATE devices SET revoked_at=coalesce(revoked_at,?),updated_at=? WHERE user_id=? AND id=?").bind(stamp, stamp, userId, deviceId(id)),
    database.prepare("UPDATE playback_sessions SET state='stopped',ended_at=?,updated_at=?,token_revision=token_revision+1 WHERE user_id=? AND device_id=? AND state IN ('created','opening','ready','playing','paused')").bind(stamp, stamp, userId, id),
  ]);
  return Number(results[0].meta.changes ?? 0) > 0;
}

export async function deviceConnectionCounts(database: D1Database | undefined): Promise<{ lan: number; public: number }> {
  if (cloudPlaybackEnabled()) return playbackRpc<{ lan: number; public: number }>("novi_device_connection_counts");
  const devices = await listDevices(database);
  return { lan: devices.filter((device) => device.lastLanSeenAt !== null).length, public: devices.filter((device) => device.lastPublicSeenAt !== null).length };
}

async function digest(value: string) { const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)); return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join(""); }
