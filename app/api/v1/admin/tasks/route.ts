import { cloudTaskApiGuard } from "@/modules/tasks/cloud-api";
import { serverStoreConfigured } from "@/modules/deployment/server-store";
import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { createCloudTaskExecutors } from "@/modules/tasks/cloud-executors";
import { listTaskDefinitions, listTaskRuns, seedTaskDefinitions } from "@/modules/tasks/repository";
import { JobStorageError } from "@/modules/jobs/cloud-store";
import { problemFor, json } from "@/modules/http/problem";
const problem = problemFor("Task error");

export async function GET() {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to view tasks.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can view tasks.");
  const blocked = cloudTaskApiGuard(); if (blocked) return blocked;
  if (!serverStoreConfigured()) return problem(503, "task_storage_unavailable", "Task storage is unavailable.");
  try {
    await seedTaskDefinitions(undefined);
    const executors = createCloudTaskExecutors();
    const [definitions, runs] = await Promise.all([listTaskDefinitions(undefined), listTaskRuns(undefined)]);
    return json({ tasks: definitions.filter(row => executors.get(row.taskKey)).map((row) => ({ ...row, runnable: Boolean(executors.get(row.taskKey)) })), runs });
  } catch (error) {
    if (error instanceof JobStorageError) return problem(503, error.code, error.message);
    throw error;
  }
}
