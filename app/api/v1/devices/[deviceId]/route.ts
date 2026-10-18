import { getNoviUser } from "@/modules/accounts/supabase-server";
import { deviceId } from "@/modules/domain/ids";
import { revokeDevice } from "@/modules/devices/registration";
import { cloudPlaybackEnabled, PlaybackStorageError } from "@/modules/playback/cloud-session-store";
import { getRuntimeBindings } from "@/modules/runtime";

export async function DELETE(_request: Request, context: { params: Promise<{ deviceId: string }> }) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to revoke a playback device.");
  const database = getRuntimeBindings().DB; if (!database && !cloudPlaybackEnabled()) return problem(503, "device_storage_unavailable", "Device storage is unavailable.");
  let id: string; try { id = deviceId((await context.params).deviceId); } catch { return problem(400, "invalid_device_id", "A valid device ID is required."); }
  try { await revokeDevice(database, user.id, id); }
  catch (error) { if (error instanceof PlaybackStorageError) return problem(503, error.code, "Playback device storage is temporarily unavailable."); return problem(500, "device_revoke_failed", "Novi could not revoke this playback device."); }
  return new Response(null, { status: 204, headers: { "cache-control": "private, no-store" } });
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Device error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
