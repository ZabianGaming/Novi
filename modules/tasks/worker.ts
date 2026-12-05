import { withCloudTaskSignal } from "./cloud-context.ts";
import { runDurableTask, type DurableTaskContext } from "../jobs/runner.ts";
import { incrementMetric } from "../observability/metrics.ts";
import { cloudReadyJobs, jobRpc } from "../jobs/cloud-store.ts";

type TaskExecutor = (payload: unknown, context: DurableTaskContext) => Promise<unknown>;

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
