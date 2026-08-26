import { ensureNoviSchema } from "../persistence.ts";
import { deviceId } from "../domain/ids.ts";
import { normalizeDeviceProfile } from "./profiles.ts";
import type { RegisteredDevice } from "./types.ts";

export interface DeviceRegistrationInput { id: string; name: string; client: string; clientVersion: string; profile?: unknown }

export async function registerDevice(database: D1Database, userId: string, input: DeviceRegistrationInput): Promise<RegisteredDevice> {
  await ensureNoviSchema(database);
  const id = deviceId(input.id); const name = input.name.trim().slice(0, 80); const client = input.client.trim().slice(0, 80); const clientVersion = input.clientVersion.trim().slice(0, 40);
  if (!name || !client || !clientVersion) throw new TypeError("Device name, client, and version are required.");
  const profile = normalizeDeviceProfile(input.profile, id, name, client); const stamp = new Date().toISOString();
  await database.prepare(`INSERT INTO devices (id, user_id, name, client, client_version, profile_json, profile_version, last_seen_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, id) DO UPDATE SET name=excluded.name, client=excluded.client, client_version=excluded.client_version, profile_json=excluded.profile_json, profile_version=excluded.profile_version, last_seen_at=excluded.last_seen_at, updated_at=excluded.updated_at`)
    .bind(id, userId, name, client, clientVersion, JSON.stringify(profile), profile.profileVersion, stamp, stamp, stamp).run();
  return { id, userId, name, client, clientVersion, profile, profileVersion: profile.profileVersion, lastSeenAt: stamp, createdAt: stamp, updatedAt: stamp };
}

export async function getDevice(database: D1Database, userId: string, id: string): Promise<RegisteredDevice | null> {
  await ensureNoviSchema(database);
  const row = await database.prepare("SELECT id, user_id AS userId, name, client, client_version AS clientVersion, profile_json AS profileJson, profile_version AS profileVersion, last_seen_at AS lastSeenAt, created_at AS createdAt, updated_at AS updatedAt FROM devices WHERE user_id = ? AND id = ?").bind(userId, deviceId(id)).first<Omit<RegisteredDevice, "id" | "profile"> & { id: string; profileJson: string }>();
  return row ? { ...row, id: deviceId(row.id), profile: normalizeDeviceProfile(JSON.parse(row.profileJson), row.id, row.name, row.client) } : null;
}
