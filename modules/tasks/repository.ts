import { deploymentMode } from "../deployment/profile.ts";
import { CLOUD_TASK_KEYS } from "./cloud-task-keys.ts";
import { ensureNoviSchema } from "../persistence.ts";
import { DEFAULT_TASKS } from "./registry.ts";
import { catalogConnection } from "../media-items/cloud-catalog.ts";
import { cloudJobStoreEnabled, enqueueCloudJob, jobResult, jobRpc, JobStorageError } from "../jobs/cloud-store.ts";
import type { DurableTaskOptions } from "../jobs/runner.ts";
import { wakeBackgroundWork } from "./wake.ts";

export async function seedTaskDefinitions(database: D1Database | undefined) {
  if (cloudJobStoreEnabled()) {
    await jobRpc("novi_seed_task_definitions", { p_definitions: DEFAULT_TASKS.filter(task => deploymentMode() !== "cloud" || (CLOUD_TASK_KEYS as readonly string[]).includes(task.taskKey)).map((task) => ({
      task_key: task.taskKey, name: task.name, description: task.description, default_trigger_json: task.defaultTrigger,
      enabled: task.enabled, max_runtime_seconds: task.maxRuntimeSeconds, max_attempts: task.maxAttempts, concurrency_group: task.concurrencyGroup,
    })) });
    return;
  }
  if (!database) throw new JobStorageError();
  await ensureNoviSchema(database); const stamp = new Date().toISOString();
  await database.batch(DEFAULT_TASKS.map((task) => database.prepare(`INSERT INTO task_definitions (task_key, name, description, default_trigger_json, enabled, max_runtime_seconds, max_attempts, concurrency_group, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(task_key) DO UPDATE SET name=excluded.name, description=excluded.description, default_trigger_json=excluded.default_trigger_json, max_runtime_seconds=excluded.max_runtime_seconds, max_attempts=excluded.max_attempts, concurrency_group=excluded.concurrency_group, updated_at=excluded.updated_at`)
    .bind(task.taskKey, task.name, task.description, JSON.stringify(task.defaultTrigger), task.enabled ? 1 : 0, task.maxRuntimeSeconds, task.maxAttempts, task.concurrencyGroup, stamp, stamp)));
}

export async function requestTaskCancellation(database: D1Database | undefined, runId: string) {
  if (cloudJobStoreEnabled()) return jobRpc<boolean>("novi_cancel_job", { p_run_id: runId });
  if (!database) throw new JobStorageError();
  await ensureNoviSchema(database); const stamp = new Date().toISOString();
  const result = await database.prepare("UPDATE job_runs SET cancel_requested_at = ?, updated_at = ? WHERE id = ? AND state IN ('queued', 'retry', 'running')").bind(stamp, stamp, runId).run();
  return Number(result.meta.changes ?? 0) === 1;
}

export async function recoverStaleTaskLeases(database: D1Database | undefined, staleBefore: string) {
  if (cloudJobStoreEnabled()) return jobRpc<number>("novi_recover_job_leases", { p_stale_before: staleBefore });
  if (!database) throw new JobStorageError();
  await ensureNoviSchema(database); const stamp = new Date().toISOString();
  const result = await database.prepare("UPDATE job_runs SET state = 'retry', claim_token = NULL, worker_id = NULL, available_at = ?, updated_at = ? WHERE state = 'running' AND (heartbeat_at IS NULL OR heartbeat_at < ?)").bind(stamp, stamp, staleBefore).run();
  return Number(result.meta.changes ?? 0);
}

export interface StoredTaskDefinition {
  taskKey: string; name: string; description: string; defaultTrigger: unknown; enabled: boolean;
  maxRuntimeSeconds: number; maxAttempts: number; concurrencyGroup: string;
}

export async function listTaskDefinitions(database: D1Database | undefined): Promise<StoredTaskDefinition[]> {
  if (cloudJobStoreEnabled()) {
    try {
      const { client, serverId } = catalogConnection();
      const rows = await jobResult(() => client.from("novi_task_definitions").select("*").eq("server_id", serverId).order("name"));
      return (rows || []).map((row) => ({ taskKey: row.task_key, name: row.name, description: row.description,
        defaultTrigger: row.default_trigger_json, enabled: row.enabled, maxRuntimeSeconds: row.max_runtime_seconds,
        maxAttempts: row.max_attempts, concurrencyGroup: row.concurrency_group }));
    } catch { throw new JobStorageError(); }
  }
  if (!database) throw new JobStorageError();
  await ensureNoviSchema(database);
  const rows = await database.prepare("SELECT task_key AS taskKey,name,description,default_trigger_json AS defaultTriggerJson,enabled,max_runtime_seconds AS maxRuntimeSeconds,max_attempts AS maxAttempts,concurrency_group AS concurrencyGroup FROM task_definitions ORDER BY name").all<Omit<StoredTaskDefinition, "defaultTrigger" | "enabled"> & { defaultTriggerJson: string; enabled: number }>();
  return rows.results.map(({ defaultTriggerJson, enabled, ...row }) => ({ ...row, enabled: enabled === 1, defaultTrigger: JSON.parse(defaultTriggerJson) }));
}

export async function listTaskRuns(database: D1Database | undefined) {
  if (cloudJobStoreEnabled()) {
    try {
      const { client, serverId } = catalogConnection();
      const rows = await jobResult(() => client.from("novi_job_runs").select("id,task_key,state,progress,detail,started_at,completed_at,updated_at").eq("server_id", serverId).order("updated_at", { ascending: false }).order("id").limit(100));
      return (rows || []).map((row) => ({ id: row.id, taskKey: row.task_key, state: row.state, progress: row.progress, detail: row.detail,
        startedAt: row.started_at, completedAt: row.completed_at, updatedAt: row.updated_at }));
    } catch { throw new JobStorageError(); }
  }
  if (!database) throw new JobStorageError();
  await ensureNoviSchema(database);
  return (await database.prepare("SELECT id,task_key AS taskKey,state,progress,detail,started_at AS startedAt,completed_at AS completedAt,updated_at AS updatedAt FROM job_runs ORDER BY updated_at DESC LIMIT 100").all()).results;
}

export async function listTaskHistory(database: D1Database | undefined, taskKey: string | null = null) {
  if (cloudJobStoreEnabled()) {
    try {
      const { client, serverId } = catalogConnection();
      let query = client.from("novi_task_history").select("id,job_run_id,task_key,status,trigger,started_at,ended_at,duration_ms,detail,error_code,created_at").eq("server_id", serverId);
      if (taskKey) query = query.eq("task_key", taskKey);
      const rows = await jobResult(() => query.order("created_at", { ascending: false }).order("id").limit(500));
      return (rows || []).map((row) => ({ id: row.id, jobRunId: row.job_run_id, taskKey: row.task_key, status: row.status, trigger: row.trigger,
        startedAt: row.started_at, endedAt: row.ended_at, durationMs: row.duration_ms, detail: row.detail, errorCode: row.error_code, createdAt: row.created_at }));
    } catch { throw new JobStorageError(); }
  }
  if (!database) throw new JobStorageError();
  await ensureNoviSchema(database);
  return (await database.prepare(`SELECT id,job_run_id AS jobRunId,task_key AS taskKey,status,trigger,started_at AS startedAt,ended_at AS endedAt,duration_ms AS durationMs,detail,error_code AS errorCode,created_at AS createdAt FROM task_history${taskKey ? " WHERE task_key = ?" : ""} ORDER BY created_at DESC LIMIT 500`).bind(...(taskKey ? [taskKey] : [])).all()).results;
}

export async function enqueueTask(database: D1Database | undefined, options: DurableTaskOptions, availableAt = new Date().toISOString()) {
  if (cloudJobStoreEnabled()) {
    const { run, inserted } = await enqueueCloudJob(options, availableAt);
    if (inserted && options.trigger !== "schedule") wakeBackgroundWork("tasks");
    return { id: run.id, state: run.state, inserted };
  }
  if (!database) throw new JobStorageError();
  await ensureNoviSchema(database);
  const id = crypto.randomUUID();
  const result = await database.prepare(`INSERT OR IGNORE INTO job_runs (id,task_key,idempotency_key,state,progress,attempts,available_at,payload_json,deadline_at,created_at,updated_at)
    VALUES (?,?,?,'queued',0,0,?,?,?,?,?)`).bind(id, options.taskKey, options.idempotencyKey, availableAt, JSON.stringify(options.payload ?? {}),
    options.maxRuntimeMs ? new Date(Date.parse(availableAt) + options.maxRuntimeMs).toISOString() : null, availableAt, availableAt).run();
  const row = await database.prepare("SELECT id,state FROM job_runs WHERE task_key=? AND idempotency_key=?").bind(options.taskKey, options.idempotencyKey).first<{ id: string; state: string }>();
  if (!row) throw new Error("Durable task could not be persisted.");
  if (Number(result.meta.changes ?? 0) === 1 && options.trigger !== "schedule") wakeBackgroundWork("tasks");
  return { ...row, inserted: Number(result.meta.changes ?? 0) === 1 };
}

export async function durableTaskCounts(database: D1Database | undefined) {
  if (cloudJobStoreEnabled()) {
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
  if (!database) throw new JobStorageError();
  const [tasks, failures] = await Promise.all([
    database.prepare("SELECT count(*) AS value FROM job_runs").first<{ value: number }>(),
    database.prepare("SELECT count(*) AS value FROM job_runs WHERE state = 'failed'").first<{ value: number }>(),
  ]);
  return { tasks: Number(tasks?.value ?? 0), failures: Number(failures?.value ?? 0) };
}
