import { getNoviUser } from "@/modules/accounts/supabase-server";
import { deviceId } from "@/modules/domain/ids";
import { ensureNoviSchema } from "@/modules/persistence";
import { getRuntimeBindings } from "@/modules/runtime";

export async function DELETE(_request: Request, context: { params: Promise<{ deviceId: string }> }) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to revoke a playback device.");
  const database = getRuntimeBindings().DB; if (!database) return problem(503, "device_storage_unavailable", "Device storage is unavailable.");
  let id: string; try { id = deviceId((await context.params).deviceId); } catch { return problem(400, "invalid_device_id", "A valid device ID is required."); }
  await ensureNoviSchema(database); const stamp = new Date().toISOString();
  await database.batch([database.prepare("UPDATE devices SET revoked_at = ?, updated_at = ? WHERE user_id = ? AND id = ?").bind(stamp, stamp, user.id, id), database.prepare("UPDATE playback_sessions SET state = 'expired', ended_at = ?, updated_at = ? WHERE user_id = ? AND device_id = ? AND state IN ('created','opening','ready','playing','paused')").bind(stamp, stamp, user.id, id)]);
  return new Response(null, { status: 204, headers: { "cache-control": "private, no-store" } });
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Device error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
