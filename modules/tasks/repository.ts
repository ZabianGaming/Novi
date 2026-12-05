import { DEFAULT_TASKS } from "./registry.ts";
import { catalogConnection } from "../media-items/cloud-catalog.ts";
import { enqueueCloudJob, jobResult, jobRpc, JobStorageError } from "../jobs/cloud-store.ts";
import type { DurableTaskOptions } from "../jobs/runner.ts";

export async function seedTaskDefinitions(_database: D1Database | undefined) {
  await jobRpc("novi_seed_task_definitions", { p_definitions: DEFAULT_TASKS.map((task) => ({
    task_key: task.taskKey, name: task.name, description: task.description, default_trigger_json: task.defaultTrigger,
    enabled: task.enabled, max_runtime_seconds: task.maxRuntimeSeconds, max_attempts: task.maxAttempts, concurrency_group: task.concurrencyGroup,
  })) });
}

export async function requestTaskCancellation(_database: D1Database | undefined, runId: string) {
  return jobRpc<boolean>("novi_cancel_job", { p_run_id: runId });
}

export async function recoverStaleTaskLeases(_database: D1Database | undefined, staleBefore: string) {
  return jobRpc<number>("novi_recover_job_leases", { p_stale_before: staleBefore });
}

interface StoredTaskDefinition {
  taskKey: string; name: string; description: string; defaultTrigger: unknown; enabled: boolean;
  maxRuntimeSeconds: number; maxAttempts: number; concurrencyGroup: string;
}

export async function listTaskDefinitions(_database: D1Database | undefined): Promise<StoredTaskDefinition[]> {
  try {
    const { client, serverId } = catalogConnection();
    const rows = await jobResult(() => client.from("novi_task_definitions").select("*").eq("server_id", serverId).order("name"));
    return (rows || []).map((row) => ({ taskKey: row.task_key, name: row.name, description: row.description,
      defaultTrigger: row.default_trigger_json, enabled: row.enabled, maxRuntimeSeconds: row.max_runtime_seconds,
      maxAttempts: row.max_attempts, concurrencyGroup: row.concurrency_group }));
  } catch { throw new JobStorageError(); }
}

export async function listTaskRuns(_database: D1Database | undefined) {
  try {
    const { client, serverId } = catalogConnection();
    const rows = await jobResult(() => client.from("novi_job_runs").select("id,task_key,state,progress,detail,started_at,completed_at,updated_at").eq("server_id", serverId).order("updated_at", { ascending: false }).order("id").limit(100));
    return (rows || []).map((row) => ({ id: row.id, taskKey: row.task_key, state: row.state, progress: row.progress, detail: row.detail,
      startedAt: row.started_at, completedAt: row.completed_at, updatedAt: row.updated_at }));
  } catch { throw new JobStorageError(); }
}

export async function listTaskHistory(_database: D1Database | undefined, taskKey: string | null = null) {
  try {
    const { client, serverId } = catalogConnection();
    let query = client.from("novi_task_history").select("id,job_run_id,task_key,status,trigger,started_at,ended_at,duration_ms,detail,error_code,created_at").eq("server_id", serverId);
    if (taskKey) query = query.eq("task_key", taskKey);
    const rows = await jobResult(() => query.order("created_at", { ascending: false }).order("id").limit(500));
    return (rows || []).map((row) => ({ id: row.id, jobRunId: row.job_run_id, taskKey: row.task_key, status: row.status, trigger: row.trigger,
      startedAt: row.started_at, endedAt: row.ended_at, durationMs: row.duration_ms, detail: row.detail, errorCode: row.error_code, createdAt: row.created_at }));
  } catch { throw new JobStorageError(); }
}

export async function enqueueTask(_database: D1Database | undefined, options: DurableTaskOptions, availableAt = new Date().toISOString()) {
  const { run, inserted } = await enqueueCloudJob(options, availableAt);
  return { id: run.id, state: run.state, inserted };
}

export async function durableTaskCounts(_database: D1Database | undefined) {
  try {
    const { client, serverId } = catalogConnection();
    const [tasks, failures] = await Promise.all([
      client.from("novi_job_runs").select("id", { count: "exact", head: true }).eq("server_id", serverId),
      client.from("novi_job_runs").select("id", { count: "exact", head: true }).eq("server_id", serverId).eq("state", "failed"),
    ]);
    if (tasks.error || failures.error) throw new JobStorageError();
    return { tasks: tasks.count ?? 0, failures: failures.count ?? 0 };
  } catch { throw new JobStorageError(); }
}
