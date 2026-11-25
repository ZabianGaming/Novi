import type { MaintenanceTask } from "./tasks.ts";
import { maintenanceConnection, maintenanceResult } from "./store.ts";

/**
 * Removes saved magnet records (Settings > Saved versions sources) left behind after
 * every manual saved version using them was removed (issue #28). The rules live in
 * novi_prune_orphaned_saved_media_torrents (migration 202611180002) and are rechecked
 * at deletion time:
 * - a record goes only when no saved version for any title or episode uses it;
 * - a record still named as a title's default source is kept;
 * - saved versions, preferences, automatic picks, TorBox downloads and AirLock are
 *   never touched.
 * Saved sources belong to a TorBox account, so the task needs TorBox configured.
 */
type Totals = { removed: number; batches: number };
const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
function totals(cursor: unknown): Totals {
  const value = cursor && typeof cursor === "object" ? cursor as Record<string, unknown> : {};
  return { removed: count(value.removed), batches: count(value.batches) };
}

export interface OrphanedSavedSourceSources {
  /** The TorBox account scope saved sources belong to; null when TorBox is not configured. */
  account(): Promise<string | null>;
  /** Aborted at the batch deadline, so a batch never outlives its lease. */
  prune(account: string, limit: number, signal: AbortSignal): Promise<{ removed?: number; more?: boolean }>;
}

export const defaultOrphanedSavedSourceSources: OrphanedSavedSourceSources = {
  async account() { return (await import("../acquisition/version-store.ts")).versionAccountScope(); },
  async prune(account, limit, signal) {
    const { client, serverId } = maintenanceConnection();
    return await maintenanceResult(() => client.rpc("novi_prune_orphaned_saved_media_torrents", { p_server_id: serverId, p_account: account, p_limit: limit }).abortSignal(signal)) as Record<string, number | boolean>;
  },
};

export function createOrphanedSavedSourcesTask(sources: OrphanedSavedSourceSources = defaultOrphanedSavedSourceSources): MaintenanceTask {
  return {
    key: "saved-sources.remove-orphaned",
    name: "Remove orphaned saved sources",
    description: "Removes saved magnet records left behind after every saved version using them was removed.",
    conditions: "Rechecks at deletion time that no saved version for any title or episode uses the record and no title names it as its default source. Never touches saved versions, automatic picks, TorBox downloads or AirLock.",
    intervalDays: 30,
    batchLimit: 500,
    leaseSeconds: 120,
    async run({ cursor, signal, limit }) {
      const sum = totals(cursor);
      const account = await sources.account();
      signal.throwIfAborted();
      if (!account) return { outcome: "skipped", result: sum, reason: "TorBox is not configured, so saved sources cannot be checked." };
      const pruned = await sources.prune(account, limit, signal);
      const next: Totals = { removed: sum.removed + count(pruned.removed), batches: sum.batches + 1 };
      return pruned.more ? { outcome: "more", result: next, cursor: next } : { outcome: "done", result: next };
    },
  };
}

export const orphanedSavedSourcesTask = createOrphanedSavedSourcesTask();
