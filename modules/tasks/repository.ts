import { ensureNoviSchema } from "../persistence.ts";
import { DEFAULT_TASKS } from "./registry.ts";

export async function seedTaskDefinitions(database: D1Database) {
  await ensureNoviSchema(database); const stamp = new Date().toISOString();
  await database.batch(DEFAULT_TASKS.map((task) => database.prepare(`INSERT INTO task_definitions (task_key, name, description, default_trigger_json, enabled, max_runtime_seconds, max_attempts, concurrency_group, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(task_key) DO UPDATE SET name=excluded.name, description=excluded.description, default_trigger_json=excluded.default_trigger_json, max_runtime_seconds=excluded.max_runtime_seconds, max_attempts=excluded.max_attempts, concurrency_group=excluded.concurrency_group, updated_at=excluded.updated_at`)
    .bind(task.taskKey, task.name, task.description, JSON.stringify(task.defaultTrigger), task.enabled ? 1 : 0, task.maxRuntimeSeconds, task.maxAttempts, task.concurrencyGroup, stamp, stamp)));
}

export async function requestTaskCancellation(database: D1Database, runId: string) {
  await ensureNoviSchema(database); const stamp = new Date().toISOString();
  const result = await database.prepare("UPDATE job_runs SET cancel_requested_at = ?, updated_at = ? WHERE id = ? AND state IN ('queued', 'retry', 'running')").bind(stamp, stamp, runId).run();
  return Number(result.meta.changes ?? 0) === 1;
}

export async function recoverStaleTaskLeases(database: D1Database, staleBefore: string) {
  await ensureNoviSchema(database); const stamp = new Date().toISOString();
  const result = await database.prepare("UPDATE job_runs SET state = 'retry', claim_token = NULL, worker_id = NULL, available_at = ?, updated_at = ? WHERE state = 'running' AND (heartbeat_at IS NULL OR heartbeat_at < ?)").bind(stamp, stamp, staleBefore).run();
  return Number(result.meta.changes ?? 0);
}
