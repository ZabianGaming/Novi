import { cloudTaskApiGuard } from "@/modules/tasks/cloud-api";
import { cloudJobStoreEnabled } from "@/modules/jobs/cloud-store";
import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { getRuntimeBindings } from "@/modules/runtime";
import { createDefaultTaskExecutors } from "@/modules/tasks/default-executors";
import { taskDefinition } from "@/modules/tasks/registry";
import { enqueueTask, seedTaskDefinitions } from "@/modules/tasks/repository";
import { JobStorageError } from "@/modules/jobs/cloud-store";

export async function POST(_request: Request, context: { params: Promise<{ taskKey: string }> }) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to run tasks.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can run tasks.");
  const blocked = cloudTaskApiGuard(); if (blocked) return blocked;
  const database = getRuntimeBindings().DB;
  if (!database && !cloudJobStoreEnabled()) return problem(503, "task_storage_unavailable", "Task storage is unavailable.");
  const key = (await context.params).taskKey;
  const definition = taskDefinition(key);
  if (!definition) return problem(404, "task_not_found", "That task is not registered.");
  if (!createDefaultTaskExecutors(database).get(key)) return problem(409, "task_executor_unavailable", "That task is not available in the production executor yet.");
  try {
    await seedTaskDefinitions(database);
    const run = await enqueueTask(database, { taskKey: key, idempotencyKey: `manual:${crypto.randomUUID()}`, trigger: "manual",
      maxRuntimeMs: definition.maxRuntimeSeconds * 1000, maxAttempts: definition.maxAttempts, concurrencyGroup: definition.concurrencyGroup });
    return Response.json({ runId: run.id, state: run.state }, { status: 202, headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    if (error instanceof JobStorageError) return problem(503, error.code, error.message);
    throw error;
  }
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Task error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
