import { withCloudTaskSignal } from "./cloud-context.ts";
import { runDurableTask, type DurableTaskContext } from "../jobs/runner.ts";
import { ensureNoviSchema } from "../persistence.ts";
import { incrementMetric } from "../observability/metrics.ts";
import { cloudJobStoreEnabled, cloudReadyJobs, jobRpc } from "../jobs/cloud-store.ts";

export type TaskExecutor = (payload: unknown, context: DurableTaskContext) => Promise<unknown>;

interface ReadyRun {
  id: string;
  taskKey: string;
  idempotencyKey: string;
  payloadJson: string;
  maxAttempts: number;
  maxRuntimeSeconds: number;
  concurrencyGroup: string;
}

export class TaskExecutorRegistry {
  private readonly executors = new Map<string, TaskExecutor>();

  register(taskKey: string, executor: TaskExecutor) {
    if (!taskKey.trim()) throw new TypeError("Task key is required.");
    if (this.executors.has(taskKey)) throw new Error(`Duplicate task executor: ${taskKey}`);
    this.executors.set(taskKey, executor);
    return this;
  }

  get(taskKey: string) { return this.executors.get(taskKey) ?? null; }
  keys() { return [...this.executors.keys()].sort(); }
}

export class TaskWorker {
  private readonly database: D1Database | undefined;
  private readonly registry: TaskExecutorRegistry;
  private readonly workerId: string;
  constructor(database: D1Database | undefined, registry: TaskExecutorRegistry, workerId: string) { this.database = database; this.registry = registry; this.workerId = workerId; }

  async runOnce(limit = 4, options: { maxRuntimeMs?: number; signal?: AbortSignal } = {}) {
    if (cloudJobStoreEnabled()) return this.runCloudOnce(limit, options);
    if (!this.database) throw new Error("Local task storage is unavailable.");
    await ensureNoviSchema(this.database);
    const rows = await this.database.prepare(`SELECT r.id, r.task_key AS taskKey, r.idempotency_key AS idempotencyKey, r.payload_json AS payloadJson,
      d.max_attempts AS maxAttempts, d.max_runtime_seconds AS maxRuntimeSeconds, d.concurrency_group AS concurrencyGroup
      FROM job_runs r JOIN task_definitions d ON d.task_key = r.task_key
      WHERE d.enabled = 1 AND r.state IN ('queued','retry') AND r.available_at <= ?
      AND NOT EXISTS (
        SELECT 1 FROM job_runs active JOIN task_definitions active_definition ON active_definition.task_key = active.task_key
        WHERE active.state = 'running' AND active_definition.concurrency_group = d.concurrency_group
      )
      ORDER BY r.available_at, r.created_at LIMIT ?`)
      .bind(new Date().toISOString(), Math.max(1, Math.min(16, limit))).all<ReadyRun>();

    const results: Array<{ id: string; taskKey: string; state: string; skipped?: boolean; detail?: string }> = [];
    for (const row of rows.results) {
      const executor = this.registry.get(row.taskKey);
      if (!executor) { results.push({ id: row.id, taskKey: row.taskKey, state: "queued", skipped: true, detail: "No production executor is registered." }); continue; }
      let payload: unknown = {};
      try { payload = JSON.parse(row.payloadJson); } catch { payload = {}; }
      try {
        const result = await runDurableTask(this.database, {
          taskKey: row.taskKey,
          idempotencyKey: row.idempotencyKey,
          payload,
          leaseMs: 60_000,
          maxAttempts: row.maxAttempts,
          maxRuntimeMs: row.maxRuntimeSeconds * 1_000,
          workerId: this.workerId,
          trigger: row.idempotencyKey.startsWith("manual:") ? "manual" : "schedule",
        }, (context) => executor(payload, context));
        if (result.executed) incrementMetric("task_runs_total");
        results.push({ id: row.id, taskKey: row.taskKey, state: result.state });
      } catch (error) {
        incrementMetric("task_failures_total");
        results.push({ id: row.id, taskKey: row.taskKey, state: "failed", detail: error instanceof Error ? error.message : "Task execution failed." });
      }
    }
    return results;
  }

  private async runCloudOnce(limit: number, options: { maxRuntimeMs?: number; signal?: AbortSignal }) {
    // Recovery also runs inside atomic claim; a quiet queue need not wait for
    // a maintenance task sharing the abandoned concurrency group.
    await jobRpc("novi_recover_job_leases");
    const rows = await cloudReadyJobs(this.registry.keys(), limit);
    const results: Array<{ id: string; taskKey: string; state: string; skipped?: boolean; detail?: string }> = [];
    for (const row of rows) {
      if (options.signal?.aborted) break;
      const executor = this.registry.get(row.task_key);
      if (!executor) continue;
      try {
        const maxRuntimeMs = Math.min(row.max_runtime_ms ?? Infinity, options.maxRuntimeMs ?? Infinity);
        const result = await runDurableTask(this.database, { taskKey: row.task_key, idempotencyKey: row.idempotency_key,
          payload: row.payload_json, leaseMs: 60_000, maxAttempts: row.max_attempts, maxRuntimeMs: maxRuntimeMs === Infinity ? undefined : maxRuntimeMs,
          workerId: this.workerId, trigger: row.idempotency_key.startsWith("manual:") ? "manual" : "schedule",
          concurrencyGroup: row.concurrency_group }, (context) => withCloudTaskSignal(context.signal, () => executor(row.payload_json, context)));
        if (result.executed) incrementMetric("task_runs_total");
        results.push({ id: row.id, taskKey: row.task_key, state: result.state });
      } catch (error) {
        incrementMetric("task_failures_total");
        results.push({ id: row.id, taskKey: row.task_key, state: "failed", detail: error instanceof Error ? error.message : "Task execution failed." });
      }
    }
    return results;
  }
}
