import { runCloudDurableTask } from "./cloud-runner.ts";

export class TaskCancelledError extends Error { constructor(message = "Task cancellation requested.") { super(message); this.name = "TaskCancelledError"; } }
export class TaskDeadlineError extends Error { constructor(message = "Task deadline exceeded.") { super(message); this.name = "TaskDeadlineError"; } }
export class TaskLeaseLostError extends Error { constructor(message = "Task worker lease was lost.") { super(message); this.name = "TaskLeaseLostError"; } }
export interface DurableTaskContext { signal: AbortSignal; heartbeat(progress?: number, detail?: string): Promise<void>; throwIfCancelled(): Promise<void> }
export interface DurableTaskOptions { taskKey: string; idempotencyKey: string; payload?: unknown; leaseMs?: number; maxAttempts?: number; maxRuntimeMs?: number; workerId?: string; trigger?: string; parentRunId?: string; concurrencyGroup?: string }

export async function runDurableTask<T>(_database: D1Database | undefined, options: DurableTaskOptions, operation: (context: DurableTaskContext) => Promise<T>) {
  return runCloudDurableTask(options, operation);
}

