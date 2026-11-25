import type { MaintenanceTask } from "./tasks.ts";
import { maintenanceConnection, maintenanceResult } from "./store.ts";

/**
 * Removes stored My Content runtimes, watch progress and names for videos that are
 * no longer in TorBox AirLock. Moved from the page-load cleanup (durations.ts) with
 * the same protections: it only acts on a complete, successfully fetched listing
 * (the TorBox client refuses partial ones and errors stop the run), never on an
 * empty listing, and keeps names a collection still lists. It keeps every file
 * TorBox lists (myContentRetentionKeys), not only the videos shown, and skips a
 * listing where a saved download arrived without its files. Each batch re-lists
 * TorBox, so a video that returns between batches is kept.
 */
type Totals = { durations: number; progress: number; names: number; batches: number }
const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
function totals(cursor: unknown): Totals {
  const value = cursor && typeof cursor === "object" ? cursor as Record<string, unknown> : {};
  return { durations: count(value.durations), progress: count(value.progress), names: count(value.names), batches: count(value.batches) };
}

export interface MyContentCleanupSources {
  /**
   * Keys ("webId:fileId") of every file TorBox lists as a web download; throws unless the
   * listing is complete. Null when TorBox is not configured; `skip` when the listing cannot
   * prove which videos are gone.
   */
  listing(): Promise<string[] | null | { skip: string }>;
  /** Aborted at the batch deadline, so a batch never outlives its lease. */
  removeMissing(keep: string[], limit: number, signal: AbortSignal): Promise<{ skipped?: boolean; durations?: number; progress?: number; names?: number; more?: boolean }>;
  previousSuccess(): Promise<Date | null>;
}

export const defaultMyContentCleanupSources: MyContentCleanupSources = {
  async listing() {
    const [{ getTorBoxConfiguration }, { TorBoxClient }, { myContentRetentionKeys }] = await Promise.all([
      import("../torbox/config.ts"), import("../torbox/client.ts"), import("../my-content/library.ts")]);
    if (!getTorBoxConfiguration().configured) return null;
    const keys = myContentRetentionKeys(await new TorBoxClient().listWebDownloads());
    return keys ?? { skip: "TorBox listed a saved download without its files; nothing is removed from an uncertain listing." };
  },
  async removeMissing(keep, limit, signal) {
    const { client, serverId } = maintenanceConnection();
    return await maintenanceResult(() => client.rpc("novi_maintain_custom_videos", { p_server_id: serverId, p_keep: keep, p_limit: limit }).abortSignal(signal)) as Record<string, number | boolean>;
  },
  async previousSuccess() {
    const { client, serverId } = maintenanceConnection();
    const value = await maintenanceResult(() => client.rpc("novi_custom_content_last_pruned", { p_server_id: serverId })) as string | null;
    const time = value ? Date.parse(value) : NaN;
    return Number.isFinite(time) ? new Date(time) : null;
  },
};

export function createMyContentCleanupTask(sources: MyContentCleanupSources = defaultMyContentCleanupSources): MaintenanceTask {
  return {
    key: "my-content.cleanup",
    name: "Clean obsolete My Content records",
    description: "Removes saved runtimes, watch progress and names for videos no longer in TorBox AirLock.",
    conditions: "Needs a complete, successfully fetched TorBox listing; never runs on an empty listing or one where a saved download has no files. Keeps every listed file (ready or not) and names a collection still lists.",
    intervalDays: 30,
    batchLimit: 500,
    leaseSeconds: 120,
    previousSuccess: () => sources.previousSuccess(),
    async run({ cursor, signal, limit }) {
      const sum = totals(cursor);
      const keep = await sources.listing();
      signal.throwIfAborted();
      if (keep === null) return { outcome: "skipped", result: sum, reason: "TorBox is not configured." };
      if (!Array.isArray(keep)) return { outcome: "skipped", result: sum, reason: keep.skip };
      if (!keep.length) return { outcome: "skipped", result: sum, reason: "TorBox listed no My Content videos; nothing is removed on an empty listing." };
      const removed = await sources.removeMissing(keep, limit, signal);
      if (removed.skipped) return { outcome: "skipped", result: sum, reason: "The listing was empty; nothing was removed." };
      const next: Totals = { durations: sum.durations + count(removed.durations), progress: sum.progress + count(removed.progress), names: sum.names + count(removed.names), batches: sum.batches + 1 };
      const result = { ...next, listed: keep.length };
      return removed.more ? { outcome: "more", result, cursor: next } : { outcome: "done", result };
    },
  };
}

export const myContentCleanupTask = createMyContentCleanupTask();
