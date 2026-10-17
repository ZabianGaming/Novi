import { catalogConnection } from "../media-items/cloud-catalog.ts";
import type { DurableTaskOptions } from "./runner.ts";

export class JobStorageError extends Error {
  readonly status = 503;
  readonly code = "task_storage_unavailable";
  constructor(message = "Supabase task storage is unavailable. Check the job queue migration and deployment credentials.") { super(message); }
}

export function cloudJobStoreEnabled() {
  const mode = process.env.NOVI_JOB_STORE || "local";
  if (mode !== "local" && mode !== "supabase") throw new JobStorageError("NOVI_JOB_STORE must be local or supabase.");
  return mode === "supabase";
}

export interface CloudJobRun {
  id: string; task_key: string; idempotency_key: string; state: string; attempts: number;
  payload_json: unknown; claim_token: string | null; deadline_at: string | null;
  max_attempts: number; max_runtime_ms: number | null; concurrency_group: string;
  progress: number; detail: string | null; started_at: string | null;
  completed_at: string | null; updated_at: string;
}

/** All failures are closed. Never read or write a local job as a fallback. */
export async function jobResult<T>(operation: () => PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  try { const result = await operation(); if (result.error) throw result.error; return result.data; }
  catch { throw new JobStorageError(); }
}

export async function jobRpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  try {
    const { client, serverId } = catalogConnection();
    return await jobResult(() => client.rpc(name, { ...args, p_server_id: serverId })) as T;
  } catch { throw new JobStorageError(); }
}

export async function enqueueCloudJob(options: DurableTaskOptions, availableAt?: string) {
  return jobRpc<{ inserted: boolean; run: CloudJobRun }>("novi_enqueue_job", { p_job: {
    id: crypto.randomUUID(), task_key: options.taskKey, idempotency_key: options.idempotencyKey,
    payload_json: options.payload ?? {}, available_at: availableAt,
    max_attempts: options.maxAttempts ?? 5, max_runtime_ms: options.maxRuntimeMs ?? null,
    concurrency_group: options.concurrencyGroup ?? options.taskKey,
    trigger: options.trigger ?? "internal", parent_run_id: options.parentRunId ?? null,
  } });
}

export async function cloudReadyJobs(executableKeys: string[], limit: number) {
  if (!executableKeys.length) return [];
  return jobRpc<CloudJobRun[]>("novi_ready_jobs", { p_task_keys: executableKeys, p_limit: Math.max(1, Math.min(16, limit)) });
}
