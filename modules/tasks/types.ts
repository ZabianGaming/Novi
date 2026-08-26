import type { TaskRunId } from "../domain/ids.ts";

export type TaskRunStatus = "queued" | "running" | "retry" | "completed" | "failed" | "cancelled" | "dead-letter";
export interface TaskDefinition { taskKey: string; name: string; description: string; defaultTrigger: unknown; enabled: boolean; maxRuntimeSeconds: number; maxAttempts: number; concurrencyGroup: string; createdAt: string; updatedAt: string }
export interface TaskRun { id: TaskRunId; taskKey: string; status: TaskRunStatus; progress: number; trigger: string; detail: string | null; errorCode: string | null; startedAt: string | null; endedAt: string | null; durationMs: number | null }
export interface PublicTaskRunDto extends Omit<TaskRun, "detail"> { detail: string | null }

export function toPublicTaskRun(run: TaskRun): PublicTaskRunDto {
  return { ...run, detail: run.detail?.slice(0, 2_000) ?? null };
}
