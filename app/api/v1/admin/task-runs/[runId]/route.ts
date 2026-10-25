import { cloudTaskApiGuard } from "@/modules/tasks/cloud-api";
import { cloudJobStoreEnabled } from "@/modules/jobs/cloud-store";
import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { getRuntimeBindings } from "@/modules/runtime";
import { requestTaskCancellation } from "@/modules/tasks/repository";
import { JobStorageError } from "@/modules/jobs/cloud-store";

export async function DELETE(_request: Request, context: { params: Promise<{ runId: string }> }) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to cancel tasks.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can cancel tasks.");
  const blocked = cloudTaskApiGuard(); if (blocked) return blocked;
  const database = getRuntimeBindings().DB;
  if (!database && !cloudJobStoreEnabled()) return problem(503, "task_storage_unavailable", "Task storage is unavailable.");
  const runId = (await context.params).runId;
  if (!/^[0-9a-f-]{36}$/i.test(runId)) return problem(400, "invalid_task_run", "A valid task run ID is required.");
  try {
    return await requestTaskCancellation(database, runId) ? new Response(null, { status: 204 }) : problem(404, "task_run_not_found", "No cancellable task run was found.");
  } catch (error) {
    if (error instanceof JobStorageError) return problem(503, error.code, error.message);
    throw error;
  }
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Task error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
