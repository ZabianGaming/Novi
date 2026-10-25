import { cloudTaskApiGuard } from "@/modules/tasks/cloud-api";
import { cloudJobStoreEnabled } from "@/modules/jobs/cloud-store";
import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { getRuntimeBindings } from "@/modules/runtime";
import { createDefaultTaskExecutors } from "@/modules/tasks/default-executors";
import { listTaskDefinitions, listTaskRuns, seedTaskDefinitions } from "@/modules/tasks/repository";
import { JobStorageError } from "@/modules/jobs/cloud-store";

export async function GET() {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to view tasks.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can view tasks.");
  const blocked = cloudTaskApiGuard(); if (blocked) return blocked;
  const database = getRuntimeBindings().DB;
  if (!database && !cloudJobStoreEnabled()) return problem(503, "task_storage_unavailable", "Task storage is unavailable.");
  try {
    await seedTaskDefinitions(database);
    const executors = createDefaultTaskExecutors(database);
    const [definitions, runs] = await Promise.all([listTaskDefinitions(database), listTaskRuns(database)]);
    return Response.json({ tasks: definitions.filter(row => database || executors.get(row.taskKey)).map((row) => ({ ...row, runnable: Boolean(executors.get(row.taskKey)) })), runs }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    if (error instanceof JobStorageError) return problem(503, error.code, error.message);
    throw error;
  }
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Task error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
