import { deviceId } from "../domain/ids.ts";
import { normalizeDeviceProfile } from "./profiles.ts";
import type { RegisteredDevice } from "./types.ts";
import { playbackRpc } from "../playback/cloud-session-store.ts";
import { cloudDevices, registerCloudDevice } from "./cloud-store.ts";
export { DeviceRevokedError } from "./cloud-store.ts";

interface DeviceRegistrationInput { id: string; name: string; client: string; clientVersion: string; platform?: string; profile?: unknown }

export async function registerDevice(_database: D1Database | undefined, userId: string, input: DeviceRegistrationInput, connection: "lan" | "public" | "unknown" = "unknown"): Promise<RegisteredDevice> {
  const id = deviceId(input.id); const name = input.name.trim().slice(0, 80); const client = input.client.trim().slice(0, 80); const clientVersion = input.clientVersion.trim().slice(0, 40);
  if (!name || !client || !clientVersion) throw new TypeError("Device name, client, and version are required.");
  const profile = normalizeDeviceProfile(input.profile, id, name, client); const profileJson = JSON.stringify(profile); const capabilityHash = await digest(profileJson); const platform = input.platform?.trim().slice(0, 80) || null;
  return registerCloudDevice(userId, { id, name, client, client_version: clientVersion, platform, profile_json: profile, profile_version: profile.profileVersion, capability_hash: capabilityHash }, connection);
}

export async function getDevice(_database: D1Database | undefined, userId: string, id: string): Promise<RegisteredDevice | null> {
  return (await cloudDevices(userId, id))[0] || null;
}

export async function listDevices(_database: D1Database | undefined, userId?: string): Promise<RegisteredDevice[]> {
  return cloudDevices(userId);
}

export async function revokeDevice(_database: D1Database | undefined, userId: string, id: string): Promise<boolean> {
  return playbackRpc<boolean>("novi_revoke_device", { p_user_id: userId, p_device_id: deviceId(id) });
}

export async function deviceConnectionCounts(_database: D1Database | undefined): Promise<{ lan: number; public: number }> {
  return playbackRpc<{ lan: number; public: number }>("novi_device_connection_counts");
}

async function digest(value: string) { const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)); return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join(""); }
