import { cloudTaskApiGuard } from "@/modules/tasks/cloud-api";
import { cloudJobStoreEnabled } from "@/modules/jobs/cloud-store";
import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { getRuntimeBindings } from "@/modules/runtime";
import { listTaskHistory } from "@/modules/tasks/repository";
import { JobStorageError } from "@/modules/jobs/cloud-store";
import { problemFor } from "@/modules/http/problem";
const problem = problemFor("Task error");

export async function GET(request: Request) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to view task history.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can view task history.");
  const blocked = cloudTaskApiGuard(); if (blocked) return blocked;
  const database = getRuntimeBindings().DB;
  if (!database && !cloudJobStoreEnabled()) return problem(503, "task_storage_unavailable", "Task storage is unavailable.");
  try {
    return Response.json({ runs: await listTaskHistory(database, new URL(request.url).searchParams.get("taskKey")) }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    if (error instanceof JobStorageError) return problem(503, error.code, error.message);
    throw error;
  }
}
