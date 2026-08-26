import { getNoviUser } from "@/modules/accounts/supabase-server";
import { ensureNoviSchema } from "@/modules/persistence";
import { getRuntimeBindings } from "@/modules/runtime";

export async function GET() {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to list playback devices.");
  const database = getRuntimeBindings().DB; if (!database) return problem(503, "device_storage_unavailable", "Device storage is unavailable."); await ensureNoviSchema(database);
  const rows = await database.prepare("SELECT id, name, client, client_version AS clientVersion, platform, profile_version AS profileVersion, capability_hash AS capabilityHash, last_seen_at AS lastSeenAt, last_lan_seen_at AS lastLanSeenAt, last_public_seen_at AS lastPublicSeenAt, created_at AS createdAt, updated_at AS updatedAt FROM devices WHERE user_id = ? AND revoked_at IS NULL ORDER BY last_seen_at DESC").bind(user.id).all();
  return Response.json({ devices: rows.results }, { headers: { "cache-control": "private, no-store" } });
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Device error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
