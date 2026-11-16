import { ensureNoviSchema } from "../persistence.ts";
import { reportFailure } from "../observability/report-failure.ts";
import { cloudJobStoreEnabled } from "./cloud-store.ts";
import { runCloudDurableTask } from "./cloud-runner.ts";

export class TaskCancelledError extends Error { constructor(message = "Task cancellation requested.") { super(message); this.name = "TaskCancelledError"; } }
export class TaskDeadlineError extends Error { constructor(message = "Task deadline exceeded.") { super(message); this.name = "TaskDeadlineError"; } }
export class TaskLeaseLostError extends Error { constructor(message = "Task worker lease was lost.") { super(message); this.name = "TaskLeaseLostError"; } }
export interface DurableTaskContext { signal: AbortSignal; heartbeat(progress?: number, detail?: string): Promise<void>; throwIfCancelled(): Promise<void> }
export interface DurableTaskOptions { taskKey: string; idempotencyKey: string; payload?: unknown; leaseMs?: number; maxAttempts?: number; maxRuntimeMs?: number; workerId?: string; trigger?: string; parentRunId?: string; concurrencyGroup?: string }

export async function runDurableTask<T>(database: D1Database | undefined, options: DurableTaskOptions, operation: (context: DurableTaskContext) => Promise<T>) {
  if (cloudJobStoreEnabled()) return runCloudDurableTask(options, operation);
  if (!database) throw new Error("Local task storage is unavailable.");
  await ensureNoviSchema(database);
  const now = new Date(); const stamp = now.toISOString(); const id = crypto.randomUUID();
  const deadlineAt = options.maxRuntimeMs ? new Date(now.getTime() + options.maxRuntimeMs).toISOString() : null;
  await database.prepare(`INSERT OR IGNORE INTO job_runs (id, task_key, idempotency_key, state, available_at, payload_json, deadline_at, worker_id, parent_run_id, created_at, updated_at)
    VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, options.taskKey, options.idempotencyKey, stamp, JSON.stringify(options.payload ?? {}), deadlineAt, options.workerId ?? null, options.parentRunId ?? null, stamp, stamp).run();
  const row = await database.prepare("SELECT id, state, attempts, available_at AS availableAt, heartbeat_at AS heartbeatAt FROM job_runs WHERE task_key = ? AND idempotency_key = ?").bind(options.taskKey, options.idempotencyKey).first<{ id: string; state: string; attempts: number; availableAt: string; heartbeatAt: string | null }>();
  if (!row) throw new Error("Durable task could not be persisted.");
  if (["completed", "failed", "cancelled", "dead-letter"].includes(row.state)) return { executed: false as const, id: row.id, state: row.state };
  const leaseMs = options.leaseMs ?? 5 * 60_000;
  const staleBefore = new Date(now.getTime() - leaseMs).toISOString();
  if (row.availableAt > stamp || row.state === "running" && row.heartbeatAt && row.heartbeatAt >= staleBefore) return { executed: false as const, id: row.id, state: row.state };
  const token = crypto.randomUUID();
  await database.prepare("UPDATE job_runs SET claim_token = ?, state = 'running', attempts = attempts + 1, started_at = coalesce(started_at, ?), heartbeat_at = ?, worker_id = ?, updated_at = ? WHERE id = ? AND cancel_requested_at IS NULL AND (state IN ('queued', 'retry') OR (state = 'running' AND (heartbeat_at IS NULL OR heartbeat_at < ?)))").bind(token, stamp, stamp, options.workerId ?? null, stamp, row.id, staleBefore).run();
  const claimed = await database.prepare("SELECT attempts, deadline_at AS deadlineAt FROM job_runs WHERE id = ? AND claim_token = ? AND state = 'running'").bind(row.id, token).first<{ attempts: number; deadlineAt: string | null }>();
  if (!claimed) return { executed: false as const, id: row.id, state: "running" };

  const controller = new AbortController();
  const remaining = claimed.deadlineAt ? Math.max(0, Date.parse(claimed.deadlineAt) - Date.now()) : null;
  const timer = remaining == null ? null : setTimeout(() => controller.abort(new TaskDeadlineError()), remaining);
  const throwIfCancelled = async () => {
    if (controller.signal.aborted) throw controller.signal.reason instanceof Error ? controller.signal.reason : new TaskCancelledError();
    const state = await database.prepare("SELECT cancel_requested_at AS cancelled FROM job_runs WHERE id = ? AND claim_token = ?").bind(row.id, token).first<{ cancelled: string | null }>();
    if (state?.cancelled) { controller.abort(new TaskCancelledError()); throw new TaskCancelledError(); }
  };
  const heartbeat = async (progress = 0, detail = "") => {
    await throwIfCancelled();
    const heartbeatAt = new Date().toISOString();
    await database.prepare("UPDATE job_runs SET progress = max(progress, ?), detail = ?, heartbeat_at = ?, updated_at = ? WHERE id = ? AND claim_token = ? AND state = 'running'").bind(Math.min(1, Math.max(0, progress)), detail.slice(0, 2_000), heartbeatAt, heartbeatAt, row.id, token).run();
  };

  try {
    const value = await operation({ signal: controller.signal, heartbeat, throwIfCancelled });
    await throwIfCancelled();
    const completedAt = new Date().toISOString();
    await database.batch([
      database.prepare("UPDATE job_runs SET state = 'completed', progress = 1, result_json = ?, completed_at = ?, heartbeat_at = ?, updated_at = ?, claim_token = NULL WHERE id = ? AND claim_token = ?").bind(safeJson(value), completedAt, completedAt, completedAt, row.id, token),
      historyStatement(database, row.id, options, "completed", stamp, completedAt, null, null),
    ]);
    return { executed: true as const, id: row.id, state: "completed" as const, value };
  } catch (error) {
    const failedAt = new Date(); const message = error instanceof Error ? error.message : "Durable task failed.";
    const cancelled = error instanceof TaskCancelledError; const deadline = error instanceof TaskDeadlineError;
    const terminal = cancelled || claimed.attempts >= (options.maxAttempts ?? 5);
    const state = cancelled ? "cancelled" : terminal ? "failed" : "retry";
    const errorCode = cancelled ? "cancelled" : deadline ? "deadline-exceeded" : "operation-failed";
    const delay = Math.min(60 * 60_000, 5_000 * 2 ** Math.max(0, claimed.attempts - 1));
    const availableAt = new Date(failedAt.getTime() + delay).toISOString();
    await database.batch([
      database.prepare("UPDATE job_runs SET state = ?, available_at = ?, detail = ?, error_code = ?, heartbeat_at = ?, completed_at = ?, updated_at = ?, claim_token = NULL WHERE id = ? AND claim_token = ?").bind(state, availableAt, message.slice(0, 2_000), errorCode, failedAt.toISOString(), terminal ? failedAt.toISOString() : null, failedAt.toISOString(), row.id, token),
      historyStatement(database, row.id, options, state, stamp, failedAt.toISOString(), message, errorCode),
    ]);
    if (state === "failed") await reportFailure({ code: "task.failed", category: "jobs", severity: "error", message: `Background job ${options.taskKey} failed its last attempt.`, subject: options.taskKey, detail: { errorCode: errorCode } });
    throw error;
  } finally { if (timer) clearTimeout(timer); }
}

function safeJson(value: unknown) { try { return JSON.stringify(value ?? null).slice(0, 20_000); } catch { return JSON.stringify({ unavailable: true }); } }
function historyStatement(database: D1Database, runId: string, options: DurableTaskOptions, status: string, startedAt: string, endedAt: string, detail: string | null, errorCode: string | null) {
  return database.prepare("INSERT INTO task_history (id, job_run_id, task_key, status, trigger, started_at, ended_at, duration_ms, detail, error_code, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), runId, options.taskKey, status, options.trigger ?? "internal", startedAt, endedAt, Math.max(0, Date.parse(endedAt) - Date.parse(startedAt)), detail?.slice(0, 2_000) ?? null, errorCode, endedAt);
}
