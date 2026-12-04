import { getNoviUser } from "@/modules/accounts/supabase-server";
import { listDevices } from "@/modules/devices/registration";
import { PlaybackStorageError } from "@/modules/playback/cloud-session-store";
import { serverStoreConfigured } from "@/modules/deployment/server-store";
import { getRuntimeBindings } from "@/modules/runtime";
import { problemFor, json } from "@/modules/http/problem";
const problem = problemFor("Device error");

export async function GET() {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to list playback devices.");
  const database = getRuntimeBindings().DB; if (!serverStoreConfigured()) return problem(503, "device_storage_unavailable", "Device storage is unavailable.");
  try {
    const devices = (await listDevices(database, user.id)).map(({ id, name, client, clientVersion, platform, profileVersion, capabilityHash, lastSeenAt, lastLanSeenAt, lastPublicSeenAt, createdAt, updatedAt }) => ({ id, name, client, clientVersion, platform, profileVersion, capabilityHash, lastSeenAt, lastLanSeenAt, lastPublicSeenAt, createdAt, updatedAt }));
    return json({ devices });
  } catch (error) { if (error instanceof PlaybackStorageError) return problem(503, error.code, "Playback device storage is temporarily unavailable."); return problem(500, "device_list_failed", "Novi could not list playback devices."); }
}
