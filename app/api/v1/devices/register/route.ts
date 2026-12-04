import { getNoviUser } from "@/modules/accounts/supabase-server";
import { registerDevice, DeviceRevokedError } from "@/modules/devices/registration";
import { PlaybackStorageError } from "@/modules/playback/cloud-session-store";
import { serverStoreConfigured } from "@/modules/deployment/server-store";
import { getRuntimeBindings } from "@/modules/runtime";
import { currentOriginKind, loadConnectionSettings } from "@/modules/network/connections";
import { incrementMetric } from "@/modules/observability/metrics";
import { problemFor, readJson, json } from "@/modules/http/problem";
const problem = problemFor("Device registration error");

export async function POST(request: Request) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to register a playback device.");
  const database = getRuntimeBindings().DB; if (!serverStoreConfigured()) return problem(503, "device_storage_unavailable", "Device storage is unavailable.");
  const input = await readJson(request, () => problem(400, "invalid_device", "A JSON device profile is required.")); if (input instanceof Response) return input;
  if (!input || typeof input !== "object") return problem(400, "invalid_device", "A valid device profile is required.");
  try { const connection = currentOriginKind(request.url, await loadConnectionSettings()); const device = await registerDevice(database, user.id, input as Parameters<typeof registerDevice>[2], connection); if (connection === "lan") incrementMetric("connections_lan_total"); else if (connection === "public") incrementMetric("connections_public_total"); return json({ device }, { status: 201 }); }
  catch (error) { if (error instanceof PlaybackStorageError) return problem(503, error.code, "Playback device storage is temporarily unavailable."); if (error instanceof DeviceRevokedError) return problem(error.status, error.code, error.message); return problem(400, "invalid_device", "The device profile is invalid."); }
}
