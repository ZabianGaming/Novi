import type { MaintenanceTask } from "./tasks.ts";
import { maintenanceConnection, maintenanceResult } from "./store.ts";
import type { StreamingProfile } from "../profiles/streaming-profile.ts";

/**
 * Restarts the background pack finder (issue #38) for seasons worth another try:
 * no pack found yet, a run that never finished, a show still airing (new episodes,
 * or a partial pack that a complete one could replace) and, monthly, ended shows
 * still without a whole-series pack. The rules live in
 * novi_claim_due_pack_requests (migration 202612210001). The pack finder runs in
 * its own Workflow; this task only starts it, a few seasons a night, so indexers
 * see little extra load.
 */
type Totals = { started: number; skipped: number };
const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
export interface DuePackRequest { tvdb_id: number; season: number; profile: StreamingProfile }

export interface PackCatchUpSources {
  /** The TorBox account scope pack requests belong to; null when TorBox is not configured. */
  account(): Promise<string | null>;
  claim(account: string, limit: number, signal: AbortSignal): Promise<DuePackRequest[]>;
  /** Starts the Workflow; false when it is unavailable or already ran today. */
  start(request: { account: string; tvdbId: number; season: number; profile: StreamingProfile }): Promise<boolean>;
}

export const defaultPackCatchUpSources: PackCatchUpSources = {
  async account() { return (await import("../acquisition/version-store.ts")).versionAccountScope(); },
  async claim(account, limit, signal) {
    const { client, serverId } = maintenanceConnection();
    return await maintenanceResult(() => client.rpc("novi_claim_due_pack_requests", { p_server: serverId, p_account: account, p_limit: limit }).abortSignal(signal)) as DuePackRequest[] ?? [];
  },
  async start(request) {
    const { requestPackConsolidation } = await import("../acquisition/pack-workflow-binding.ts");
    return await requestPackConsolidation(request) === "started";
  },
};

export function createPackCatchUpTask(sources: PackCatchUpSources = defaultPackCatchUpSources): MaintenanceTask {
  return {
    key: "packs.catch-up",
    name: "Find long-term packs",
    description: "Retries the background search for season and complete-series packs that replace single-episode downloads.",
    conditions: "Only seasons someone watched. Retries weekly while a show airs or no pack was found, monthly for ended shows, and never once a whole-series pack is in place or an ended show is covered. Packs must already be cached in TorBox and meet the 1080p standard.",
    intervalDays: 1,
    batchLimit: 10,
    leaseSeconds: 120,
    async run({ cursor, signal, limit }) {
      const previous = cursor && typeof cursor === "object" ? cursor as Record<string, unknown> : {};
      const sum: Totals = { started: count(previous.started), skipped: count(previous.skipped) };
      const account = await sources.account();
      signal.throwIfAborted();
      if (!account) return { outcome: "skipped", result: sum, reason: "TorBox is not configured, so packs cannot be checked." };
      // One batch a night keeps indexer load small; the rest wait for the next night.
      for (const due of await sources.claim(account, limit, signal)) {
        signal.throwIfAborted();
        if (await sources.start({ account, tvdbId: due.tvdb_id, season: due.season, profile: due.profile })) sum.started++;
        else sum.skipped++;
      }
      return { outcome: "done", result: sum };
    },
  };
}

export const packCatchUpTask = createPackCatchUpTask();
