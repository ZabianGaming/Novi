import { enqueueCloudJob, jobRpc, type CloudJobRun } from "./cloud-store.ts";
import { reportFailure } from "../observability/report-failure.ts";
import { TaskCancelledError, TaskDeadlineError, TaskLeaseLostError, type DurableTaskContext, type DurableTaskOptions } from "./runner.ts";

export async function runCloudDurableTask<T>(options: DurableTaskOptions, operation: (context: DurableTaskContext) => Promise<T>) {
  const { run } = await enqueueCloudJob(options);
  const leaseMs = options.leaseMs ?? 5 * 60_000;
  const claimed = await jobRpc<CloudJobRun | null>("novi_claim_job", { p_run_id: run.id, p_worker_id: options.workerId ?? "inline", p_lease_ms: leaseMs });
  if (!claimed) return { executed: false as const, id: run.id, state: run.state };
  const controller = new AbortController();
  const abort = (error: Error) => { if (!controller.signal.aborted) controller.abort(error); return error; };
  const throwIfAborted = () => { if (controller.signal.aborted) throw controller.signal.reason; };
  const heartbeat = async (progress?: number, detail?: string) => {
    throwIfAborted();
    const state = await jobRpc<string>("novi_heartbeat_job", { p_run_id: run.id, p_token: claimed.claim_token,
      p_progress: progress == null ? null : Math.min(1, Math.max(0, progress)), p_detail: detail?.slice(0, 2000) ?? null });
    if (state === "cancelled") throw abort(new TaskCancelledError());
    if (state === "deadline-exceeded") throw abort(new TaskDeadlineError());
    if (state !== "running") throw abort(new TaskLeaseLostError());
    throwIfAborted();
  };
  const remaining = Math.min(claimed.deadline_at ? Math.max(0, Date.parse(claimed.deadline_at) - Date.now()) : Infinity, options.maxRuntimeMs ?? Infinity);
  const timer = remaining === Infinity ? null : setTimeout(() => abort(new TaskDeadlineError()), remaining);
  // A task can spend minutes in a service call without reporting progress.
  // Renew and poll cancellation independently, stopping on any storage failure.
  let renewing = false;
  let settled = false;
  const renew = setInterval(() => {
    if (renewing || controller.signal.aborted) return;
    renewing = true;
    void heartbeat().catch((error) => abort(error instanceof Error ? error : new TaskLeaseLostError())).finally(() => { renewing = false; });
  }, Math.max(250, Math.floor(leaseMs / 3)));
  try {
    await heartbeat();
    const value = await operation({ signal: controller.signal, heartbeat, throwIfCancelled: () => heartbeat() });
    throwIfAborted();
    const state = await jobRpc<string>("novi_finish_job", { p_run_id: run.id, p_token: claimed.claim_token,
      p_outcome: "completed", p_result: safeResult(value) });
    if (state === "lease-lost") throw abort(new TaskLeaseLostError());
    settled = true;
    if (state === "cancelled") throw abort(new TaskCancelledError());
    if (state !== "completed") throw abort(new TaskDeadlineError());
    return { executed: true as const, id: run.id, state: "completed" as const, value };
  } catch (error) {
    // A missing or expired token must never mutate state or append history.
    if (!settled && !(error instanceof TaskLeaseLostError)) {
      const cancelled = error instanceof TaskCancelledError;
      const state = await jobRpc<string>("novi_finish_job", { p_run_id: run.id, p_token: claimed.claim_token,
        p_outcome: cancelled ? "cancelled" : "failed", p_detail: error instanceof Error ? error.message.slice(0, 2000) : "Durable task failed.",
        p_error_code: cancelled ? "cancelled" : error instanceof TaskDeadlineError ? "deadline-exceeded" : "operation-failed" });
      if (state === "lease-lost") throw new TaskLeaseLostError();
      // "failed" is the last attempt; earlier attempts come back as a retry.
      if (state === "failed") await reportFailure({ code: "task.failed", category: "jobs", severity: "error", message: `Background job ${options.taskKey} failed its last attempt.`, subject: options.taskKey, detail: { errorCode: error instanceof TaskDeadlineError ? "deadline-exceeded" : "operation-failed" } });
    }
    throw error;
  } finally { clearInterval(renew); if (timer) clearTimeout(timer); }
}

function safeResult(value: unknown): unknown {
  try { const json = JSON.stringify(value ?? null); return json.length <= 20_000 ? JSON.parse(json) : { unavailable: true, reason: "result-too-large" }; }
  catch { return { unavailable: true }; }
}
