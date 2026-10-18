import { catalogConnection } from "../media-items/cloud-catalog.ts";
import { cloudJobStoreEnabled } from "../jobs/cloud-store.ts";
import { cloudActivityEnabled } from "../observability/cloud-store.ts";
import { cloudEventsEnabled } from "../events/cloud-store.ts";

export const EXECUTABLE_RETENTION_CATEGORIES = ["jobs", "activity", "events"] as const;
export type ExecutableRetentionCategory = typeof EXECUTABLE_RETENTION_CATEGORIES[number];
const countKeys = ["jobs", "job_history", "activity", "events", "event_receipts"] as const;
type Counts = Record<typeof countKeys[number], number>;
export interface RetentionExecutionResult { status: "disabled" | "busy" | "completed"; totalDeleted: number; deleted: Counts }
const emptyResult = (): RetentionExecutionResult => ({ status: "disabled", totalDeleted: 0, deleted: { jobs: 0, job_history: 0, activity: 0, events: 0, event_receipts: 0 } });
export class RetentionExecutionError extends Error {
  readonly status = 503;
  constructor() { super("Retention execution is unavailable; no successful batch was confirmed."); }
}

/** Internal explicit call only: no API, scheduler or automatic retry. Database
 * owner controls independently gate the same server/categories. R23 enables later. */
export async function runRetentionBatch(categories: ExecutableRetentionCategory[], limit = 100): Promise<RetentionExecutionResult> {
  if (!Array.isArray(categories) || categories.length === 0 || categories.length > 3
    || new Set(categories).size !== categories.length || categories.some(category => !EXECUTABLE_RETENTION_CATEGORIES.includes(category))
    || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError("Invalid retention batch.");
  if (process.env.NOVI_RETENTION_EXECUTION_ENABLED !== "true") return emptyResult();
  try {
    if (!cloudJobStoreEnabled() || !cloudActivityEnabled() || !cloudEventsEnabled()) throw new RetentionExecutionError();
    const { client, serverId } = catalogConnection();
    const { data, error } = await client.rpc("novi_retention_execute", { p_server_id: serverId, p_categories: categories, p_limit: limit })
      .abortSignal(AbortSignal.timeout(20_000));
    if (error || !data || !["disabled", "busy", "completed"].includes(data.status)
      || !data.deleted || !Number.isSafeInteger(data.totalDeleted) || data.totalDeleted < 0 || data.totalDeleted > limit) throw new RetentionExecutionError();
    const deleted = Object.fromEntries(countKeys.map(key => {
      const count: unknown = data.deleted[key];
      if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) throw new RetentionExecutionError();
      if (count > 0 && !categories.includes(key === "job_history" ? "jobs" : key === "event_receipts" ? "events" : key)) throw new RetentionExecutionError();
      return [key, count];
    })) as Counts;
    if (Object.values(deleted).reduce((sum, count) => sum + count, 0) !== data.totalDeleted
      || data.status !== "completed" && data.totalDeleted !== 0) throw new RetentionExecutionError();
    return { status: data.status, totalDeleted: data.totalDeleted, deleted };
  } catch { throw new RetentionExecutionError(); }
}
