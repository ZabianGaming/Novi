import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { json, problemFor } from "@/modules/http/problem";
import { scheduledMaintenanceAvailability } from "@/modules/maintenance/config";
import { maintenanceOverview } from "@/modules/maintenance/overview";
import { MaintenanceStorageError } from "@/modules/maintenance/store";
import { maintenanceTask } from "@/modules/maintenance/tasks";
import { runMaintenanceTick } from "@/modules/maintenance/trigger";
const problem = problemFor("Maintenance error");

/** Run now: runs the task immediately, outside the window. Leases still prevent overlap. */
export async function POST(request: Request, context: { params: Promise<{ taskKey: string }> }) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to run maintenance.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can run maintenance.");
  const key = (await context.params).taskKey;
  if (!maintenanceTask(key)) return problem(404, "maintenance_task_not_found", "That maintenance task is not registered.");
  const availability = scheduledMaintenanceAvailability();
  if (!availability.enabled) return problem(409, "maintenance_disabled", availability.reason ?? "Scheduled maintenance is disabled.");
  try {
    const run = await runMaintenanceTick({ force: key, maxBatches: 3, signal: AbortSignal.any([request.signal, AbortSignal.timeout(25_000)]) });
    const outcome = run.outcomes.find(item => item.taskKey === key);
    if (outcome && !outcome.ran && outcome.reason === "storage") return problem(503, outcome.code, outcome.error);
    if (run.skipped || !outcome?.ran) return problem(409, "maintenance_task_busy", "This task is already running. Try again when it finishes.");
    return json({ outcome, ...(await maintenanceOverview()) });
  } catch (error) {
    if (error instanceof MaintenanceStorageError) return problem(503, error.code, error.message);
    return problem(503, "maintenance_run_failed", "The maintenance task could not be started.");
  }
}
