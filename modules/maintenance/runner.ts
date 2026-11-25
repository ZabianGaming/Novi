import { reportFailure } from "../observability/report-failure.ts";
import { isMaintenanceDue, nextDueAfterSuccess, nextWindowStart, retryAt } from "./schedule.ts";
import { MaintenanceStorageError, supabaseMaintenanceStore, type MaintenanceFinish, type MaintenanceState, type MaintenanceStore } from "./store.ts";
import { MAINTENANCE_TASKS, type MaintenanceBatch, type MaintenanceTask } from "./tasks.ts";

/**
 * Runs whichever scheduled maintenance tasks are due. A lightweight periodic
 * trigger calls this (the local task tick, or the production Worker's Cron
 * Trigger); it decides from durable state, so a 30-day task needs no 30-day
 * trigger and missed runs resume in the next window.
 *
 * Per task and invocation: claim the lease (no overlapping runs), run at most
 * `maxBatches` bounded batches, then record the outcome. A failure keeps the
 * run's cursor and retries after a short backoff instead of a full interval.
 */
export interface MaintenanceRunOptions {
  now?: () => Date;
  store?: MaintenanceStore;
  tasks?: readonly MaintenanceTask[];
  /** Run now: run this task immediately, bypassing the window. */
  force?: string;
  /** Limit the sweep to one task. */
  only?: string;
  maxBatches?: number;
  signal?: AbortSignal;
}

export type MaintenanceTaskOutcome =
  | { taskKey: string; ran: false; reason: "not-due" | "busy" }
  /** The task's schedule state could not be read or written; later tasks still run. */
  | { taskKey: string; ran: false; reason: "storage"; code: string; error: string }
  | { taskKey: string; ran: true; status: MaintenanceFinish["status"]; batches: number; result: Record<string, unknown>; error?: string; leaseLost?: boolean };

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : "Maintenance task failed.").slice(0, 2000);

function abortAfter(ms: number, outer?: AbortSignal) {
  return AbortSignal.any([AbortSignal.timeout(Math.max(1000, ms)), ...(outer ? [outer] : [])]);
}

export async function runDueMaintenance(options: MaintenanceRunOptions = {}): Promise<MaintenanceTaskOutcome[]> {
  const store = options.store ?? supabaseMaintenanceStore;
  const now = options.now ?? (() => new Date());
  const only = options.force ?? options.only;
  const tasks = (options.tasks ?? MAINTENANCE_TASKS).filter(task => !only || task.key === only);
  if (only && !tasks.length) throw new RangeError(`Unknown maintenance task: ${only}`);
  const states = await store.list();
  const outcomes: MaintenanceTaskOutcome[] = [];
  for (const task of tasks) {
    options.signal?.throwIfAborted();
    try {
      let state = states.get(task.key) ?? null;
      if (!state) state = await adopt(task, store);
      if (options.force === task.key) { await store.requestRun(task.key); state = { ...state, runRequestedAt: now().toISOString() }; }
      if (!isMaintenanceDue(state, now())) { outcomes.push({ taskKey: task.key, ran: false, reason: "not-due" }); continue; }
      outcomes.push(await runTask(task, store, now, options.maxBatches ?? 1, options.signal));
    } catch (error) {
      // A storage failure for one task (e.g. its migration is missing) never skips the others.
      // Its lease, if claimed, expires on its own; the next sweep resumes from the stored cursor.
      if (options.signal?.aborted) throw error;
      outcomes.push({ taskKey: task.key, ran: false, reason: "storage", code: error instanceof MaintenanceStorageError ? error.code : "maintenance_storage_unavailable", error: errorMessage(error) });
      await reportFailure({ code: "maintenance.storage_failed", category: "jobs", severity: "warning", message: `Scheduled maintenance could not record ${task.key}.`, subject: task.key });
    }
  }
  return outcomes;
}

/** First sight of a task: carry over the schedule it replaces, if any. */
async function adopt(task: MaintenanceTask, store: MaintenanceStore): Promise<MaintenanceState> {
  const previous = task.previousSuccess ? await task.previousSuccess().catch(() => null) : null;
  const nextDue = previous ? nextDueAfterSuccess(previous, task.intervalDays) : null;
  await store.seed(task.key, previous, nextDue);
  const seeded = (await store.list()).get(task.key);
  return seeded ?? { taskKey: task.key, status: previous ? "succeeded" : "idle", lastStartedAt: null, lastFinishedAt: null, lastSuccessAt: previous?.toISOString() ?? null,
    nextDueAt: nextDue?.toISOString() ?? null, consecutiveFailures: 0, lastResult: null, lastError: null, cursor: null, runRequestedAt: null, leaseExpiresAt: null };
}

async function runTask(task: MaintenanceTask, store: MaintenanceStore, now: () => Date, maxBatches: number, outer?: AbortSignal): Promise<MaintenanceTaskOutcome> {
  const token = crypto.randomUUID();
  const claimed = await store.claim(task.key, token, task.leaseSeconds);
  if (!claimed) return { taskKey: task.key, ran: false, reason: "busy" };
  // Finish before the lease can expire, so another worker never sees it free mid-batch.
  const deadline = Date.now() + task.leaseSeconds * 1000 - 5_000;
  let cursor: unknown = claimed.cursor ?? null, batches = 0, batch: MaintenanceBatch | null = null;
  let finish: MaintenanceFinish;
  try {
    do {
      batch = await task.run({ cursor, limit: task.batchLimit, signal: abortAfter(deadline - Date.now(), outer) });
      batches += 1;
      if (batch.outcome === "more") cursor = batch.cursor;
    } while (batch.outcome === "more" && batches < maxBatches && deadline - Date.now() > task.leaseSeconds * 500 && !outer?.aborted);
    const finishedAt = now();
    finish = batch.outcome === "done"
      ? { status: "succeeded", result: batch.result, error: null, cursor: null, nextDueAt: nextDueAfterSuccess(finishedAt, task.intervalDays), succeeded: true, runComplete: true }
      : batch.outcome === "more"
        // Continue in the next tick: inside the window, or anytime for Run now.
        ? { status: "partial", result: batch.result, error: null, cursor, nextDueAt: finishedAt, succeeded: false, runComplete: false }
        // Conditions not met: nothing changed; look again in the next window.
        : { status: "skipped", result: { ...batch.result, reason: batch.reason }, error: null, cursor: claimed.cursor ?? null, nextDueAt: nextWindowStart(new Date(finishedAt.getTime() + 6 * 60 * 60_000)), succeeded: false, runComplete: true };
  } catch (error) {
    const failedAt = now(), message = errorMessage(error);
    finish = { status: "failed", result: batch?.result ?? {}, error: message, cursor, nextDueAt: retryAt(failedAt, claimed.consecutiveFailures + 1), succeeded: false, runComplete: true };
    await reportFailure({ code: "maintenance.failed", category: "jobs", severity: "error", message: `Scheduled maintenance ${task.key} failed.`, subject: task.key, detail: { consecutiveFailures: claimed.consecutiveFailures + 1 } });
  }
  const recorded = await store.finish(task.key, token, finish);
  return { taskKey: task.key, ran: true, status: finish.status, batches, result: finish.result, ...(finish.error ? { error: finish.error } : {}), ...(recorded ? {} : { leaseLost: true }) };
}
