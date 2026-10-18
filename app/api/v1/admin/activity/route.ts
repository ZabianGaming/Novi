import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { D1ActivityRepository } from "@/modules/observability/activity-repository";
import { ActivityStorageError, cloudActivityEnabled } from "@/modules/observability/cloud-store";
import { getRuntimeBindings } from "@/modules/runtime";

export async function GET(request: Request) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to view activity.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can view activity.");
  try {
    const database = getRuntimeBindings().DB;
    if (!database && !cloudActivityEnabled()) return problem(503, "activity_storage_unavailable", "Activity storage is unavailable.");
    const parameters = new URL(request.url).searchParams; const severity = parameters.get("severity");
    const records = await new D1ActivityRepository(database).list({
      ...(severity && ["debug", "info", "warning", "error"].includes(severity) ? { severity: severity as "debug" | "info" | "warning" | "error" } : {}),
      ...(parameters.get("category") ? { category: parameters.get("category")! } : {}), limit: Number(parameters.get("limit")) || 100,
    });
    return Response.json({ records }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    if (error instanceof ActivityStorageError) return problem(503, error.code, "Activity storage is temporarily unavailable.");
    throw error;
  }
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Activity error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
