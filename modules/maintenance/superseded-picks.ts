import type { MaintenanceTask } from "./tasks.ts";
import { maintenanceConnection, maintenanceResult } from "./store.ts";

/**
 * Retires automatic picks (Settings > Saved versions > Automatic picks) that a
 * manual Standard-edition mapping has superseded (issue #28, Task 2). The rules live
 * in novi_retire_superseded_curated_picks (migration 202611180001) and are rechecked
 * at deletion time:
 * - a movie pick goes when the movie has a manual theatrical/unknown mapping;
 * - a series pick goes only when every episode it covers has one;
 * - alternate-cut-only titles and partly mapped packs keep their pick;
 * - a shared torrent stays while any other title or episode still uses it;
 * - TorBox downloads, AirLock, manual mappings and preferences are never touched.
 * Manual mappings belong to a TorBox account, so the task needs TorBox configured.
 */
type Totals = { retired: number; torrents: number; batches: number };
const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
function totals(cursor: unknown): Totals {
  const value = cursor && typeof cursor === "object" ? cursor as Record<string, unknown> : {};
  return { retired: count(value.retired), torrents: count(value.torrents), batches: count(value.batches) };
}

export interface SupersededPickSources {
  /** The TorBox account scope manual mappings belong to; null when TorBox is not configured. */
  account(): Promise<string | null>;
  /** Aborted at the batch deadline, so a batch never outlives its lease. */
  retire(account: string, limit: number, signal: AbortSignal): Promise<{ retired?: number; torrents?: number; more?: boolean }>;
}

export const defaultSupersededPickSources: SupersededPickSources = {
  async account() { return (await import("../acquisition/version-store.ts")).versionAccountScope(); },
  async retire(account, limit, signal) {
    const { client, serverId } = maintenanceConnection();
    return await maintenanceResult(() => client.rpc("novi_retire_superseded_curated_picks", { p_server_id: serverId, p_account: account, p_limit: limit }).abortSignal(signal)) as Record<string, number | boolean>;
  },
};

export function createSupersededPicksTask(sources: SupersededPickSources = defaultSupersededPickSources): MaintenanceTask {
  return {
    key: "automatic-picks.retire-superseded",
    name: "Retire superseded automatic picks",
    description: "Removes automatic picks for titles and episodes that now have a manual Standard-edition saved version.",
    conditions: "Rechecks manual mappings at deletion time. Keeps picks for alternate-cut-only titles and partly mapped packs, keeps shared torrents other titles use, and never touches TorBox downloads, AirLock or manual versions.",
    intervalDays: 30,
    batchLimit: 200,
    leaseSeconds: 120,
    async run({ cursor, signal, limit }) {
      const sum = totals(cursor);
      const account = await sources.account();
      signal.throwIfAborted();
      if (!account) return { outcome: "skipped", result: sum, reason: "TorBox is not configured, so manual versions cannot be checked." };
      const removed = await sources.retire(account, limit, signal);
      const next: Totals = { retired: sum.retired + count(removed.retired), torrents: sum.torrents + count(removed.torrents), batches: sum.batches + 1 };
      return removed.more ? { outcome: "more", result: next, cursor: next } : { outcome: "done", result: next };
    },
  };
}

export const supersededPicksTask = createSupersededPicksTask();
