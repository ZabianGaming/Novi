import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { ensureNoviSchema } from "@/modules/persistence";
import { getRuntimeBindings } from "@/modules/runtime";

export async function GET() {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to view transcodes.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can view transcodes.");
  const database = getRuntimeBindings().DB; if (!database) return problem(503, "playback_storage_unavailable", "Playback storage is unavailable.");
  await ensureNoviSchema(database);
  const rows = await database.prepare(`SELECT j.id, j.state, j.weight, j.diagnostic, j.started_at AS startedAt, j.updated_at AS updatedAt,
    (SELECT count(*) FROM transcode_subscriptions s WHERE s.job_id = j.id AND s.released_at IS NULL) AS subscribers
    FROM transcode_jobs j ORDER BY j.updated_at DESC LIMIT 100`).all();
  return Response.json({ transcodes: rows.results }, { headers: { "cache-control": "private, no-store" } });
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Transcode diagnostics error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
