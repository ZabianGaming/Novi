import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { previewRetention } from "@/modules/retention/preview";
import { problemFor } from "@/modules/http/problem";
const problem = problemFor("Retention preview error");

export async function GET(request: Request) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to view retention inventory.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can view retention inventory.");
  // Scope and snapshot time come from the server, never from caller parameters.
  if ([...new URL(request.url).searchParams].length) return problem(400, "invalid_preview_query", "Retention inventory does not accept query parameters.");
  try { return Response.json(await previewRetention(), { headers: { "cache-control": "private, no-store" } }); }
  catch { return problem(503, "retention_preview_unavailable", "Retention inventory is temporarily unavailable. Check the cloud storage configuration and migration."); }
}

