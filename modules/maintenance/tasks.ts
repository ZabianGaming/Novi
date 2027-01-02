/**
 * Scheduled maintenance tasks. Each one declares its interval and batch limit and
 * runs one bounded, idempotent batch per call; the runner (runner.ts) owns timing,
 * leases, retries and the durable record. To add a task, implement
 * MaintenanceTask and list it in MAINTENANCE_TASKS.
 */
export interface MaintenanceBatchContext {
  /** Progress from the previous batch of this run, or null when starting a run. */
  cursor: unknown;
  signal: AbortSignal;
  /** Most rows a batch may change per table. */
  limit: number;
}

export type MaintenanceBatch =
  /** The run finished; the next one is due after the task's interval. */
  | { outcome: "done"; result: Record<string, unknown> }
  /** More work remains; the cursor is kept and the next batch continues the run. */
  | { outcome: "more"; result: Record<string, unknown>; cursor: unknown }
  /** Conditions were not met (nothing was changed); retried in a later window. */
  | { outcome: "skipped"; result: Record<string, unknown>; reason: string };

export interface MaintenanceTask {
  key: string;
  name: string;
  description: string;
  /** Shown in Settings: what must hold before the task changes anything. */
  conditions: string;
  intervalDays: number;
  batchLimit: number;
  /** Lease length; also the most one batch may take. */
  leaseSeconds: number;
  /** When a schedule this task replaces last succeeded, so adopting it does not rerun early. */
  previousSuccess?(): Promise<Date | null>;
  run(context: MaintenanceBatchContext): Promise<MaintenanceBatch>;
}

export { myContentCleanupTask } from "./my-content-cleanup.ts";
export { supersededPicksTask } from "./superseded-picks.ts";
export { orphanedSavedSourcesTask } from "./orphaned-saved-sources.ts";
export { torboxCleanupTask } from "./torbox-cleanup.ts";
export { packCatchUpTask } from "./pack-catch-up.ts";
export { listLinksTask } from "./list-links.ts";
export { resumeExpiryTask } from "./resume-expiry.ts";
export { linkHistoryTask, savedLinkCheckTask } from "./saved-link-checks.ts";
import { myContentCleanupTask } from "./my-content-cleanup.ts";
import { supersededPicksTask } from "./superseded-picks.ts";
import { orphanedSavedSourcesTask } from "./orphaned-saved-sources.ts";
import { torboxCleanupTask } from "./torbox-cleanup.ts";
import { packCatchUpTask } from "./pack-catch-up.ts";
import { listLinksTask } from "./list-links.ts";
import { resumeExpiryTask } from "./resume-expiry.ts";
import { linkHistoryTask, savedLinkCheckTask } from "./saved-link-checks.ts";

export const MAINTENANCE_TASKS: readonly MaintenanceTask[] = [myContentCleanupTask, supersededPicksTask, orphanedSavedSourcesTask, packCatchUpTask, torboxCleanupTask, resumeExpiryTask, listLinksTask, linkHistoryTask, savedLinkCheckTask];

export function maintenanceTask(key: string) { return MAINTENANCE_TASKS.find(task => task.key === key) ?? null; }
