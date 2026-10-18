import { getNoviUser } from "@/modules/accounts/supabase-server";
import { registerDevice, DeviceRevokedError } from "@/modules/devices/registration";
import { cloudPlaybackEnabled, PlaybackStorageError } from "@/modules/playback/cloud-session-store";
import { getRuntimeBindings } from "@/modules/runtime";
import { currentOriginKind, loadConnectionSettings } from "@/modules/network/connections";
import { incrementMetric } from "@/modules/observability/metrics";

export async function POST(request: Request) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to register a playback device.");
  const database = getRuntimeBindings().DB; if (!database && !cloudPlaybackEnabled()) return problem(503, "device_storage_unavailable", "Device storage is unavailable.");
  let input: unknown; try { input = await request.json(); } catch { return problem(400, "invalid_device", "A JSON device profile is required."); }
  if (!input || typeof input !== "object") return problem(400, "invalid_device", "A valid device profile is required.");
  try { const connection = currentOriginKind(request.url, await loadConnectionSettings(database)); const device = await registerDevice(database, user.id, input as Parameters<typeof registerDevice>[2], connection); if (connection === "lan") incrementMetric("connections_lan_total"); else if (connection === "public") incrementMetric("connections_public_total"); return Response.json({ device }, { status: 201, headers: { "cache-control": "private, no-store" } }); }
  catch (error) { if (error instanceof PlaybackStorageError) return problem(503, error.code, "Playback device storage is temporarily unavailable."); if (error instanceof DeviceRevokedError) return problem(error.status, error.code, error.message); return problem(400, "invalid_device", "The device profile is invalid."); }
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Device registration error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
