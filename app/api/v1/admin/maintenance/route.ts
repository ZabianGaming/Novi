import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { json, problemFor } from "@/modules/http/problem";
import { maintenanceOverview } from "@/modules/maintenance/overview";
const problem = problemFor("Maintenance error");

/** Settings > Scheduled maintenance: each task's schedule, last result and next run. */
export async function GET() {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to view maintenance.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can view maintenance.");
  return json(await maintenanceOverview());
}
