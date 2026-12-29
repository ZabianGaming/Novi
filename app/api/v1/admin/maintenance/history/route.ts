import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { json, problemFor } from "@/modules/http/problem";
import { maintenanceHistory } from "@/modules/maintenance/history";
import { MaintenanceStorageError } from "@/modules/maintenance/store";
const problem = problemFor("Maintenance error");

/** Settings > Scheduled maintenance > Run history: finished runs, newest first. */
export async function GET() {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to view maintenance.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can view maintenance.");
  try { return json({ runs: await maintenanceHistory() }); }
  catch (error) {
    if (error instanceof MaintenanceStorageError) return problem(503, error.code, error.message);
    return problem(503, "maintenance_history_unavailable", "Run history could not be loaded.");
  }
}
