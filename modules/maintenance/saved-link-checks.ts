import type { MaintenanceTask } from "./tasks.ts";
import { maintenanceConnection, maintenanceResult } from "./store.ts";

/**
 * Keeps Saved versions > Needs review current, and its undo history short.
 * Rules and storage: migration 202701020001 and modules/acquisition/link-review.ts.
 */
interface DueTitle { media_type: "movie" | "series"; tvdb_id: number }
const DAY_MS = 24 * 60 * 60_000;
export const LINK_CHECK_DAYS = 14;
export const LINK_HISTORY_DAYS = 30;
const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
const before = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();

export interface LinkCheckSources {
  account(): Promise<string | null>;
  due(account: string, limit: number, signal: AbortSignal): Promise<DueTitle[]>;
  check(account: string, title: DueTitle): Promise<void>;
  prune(account: string, limit: number, signal: AbortSignal): Promise<{ changes?: number; titles?: number; more?: boolean }>;
}

export const defaultLinkCheckSources: LinkCheckSources = {
  async account() { return (await import("../acquisition/version-store.ts")).versionAccountScope(); },
  async due(account, limit, signal) {
    const { client, serverId } = maintenanceConnection();
    return await maintenanceResult(() => client.rpc("novi_titles_to_check", { p_server: serverId, p_account: account, p_before: before(LINK_CHECK_DAYS), p_limit: limit }).abortSignal(signal)) as DueTitle[] ?? [];
  },
  async check(account, title) {
    const [{ reviewTitle }, { TvdbClient }, { TorBoxClient }] = await Promise.all([import("../acquisition/link-review.ts"), import("../tvdb/client.ts"), import("../torbox/client.ts")]);
    await reviewTitle({ mediaType: title.media_type, tvdbId: title.tvdb_id }, { connection: { ...maintenanceConnection(), account }, tvdb: new TvdbClient(), torbox: new TorBoxClient() });
  },
  async prune(account, limit, signal) {
    const { client, serverId } = maintenanceConnection();
    return await maintenanceResult(() => client.rpc("novi_prune_link_history", { p_server: serverId, p_account: account, p_before: before(LINK_HISTORY_DAYS), p_limit: limit }).abortSignal(signal)) as Record<string, number | boolean>;
  },
};

export function createSavedLinkCheckTask(sources: LinkCheckSources = defaultLinkCheckSources): MaintenanceTask {
  return {
    key: "saved-links.check",
    name: "Check saved links",
    description: "Checks that saved links are still cached, match their title and suit the size preset, so Needs review in Saved versions is up to date.",
    conditions: `Checks each title about every ${LINK_CHECK_DAYS} days, those never checked first. Only reads TorBox and TheTVDB: no link is changed and nothing is added to TorBox. Skipped when TorBox is not configured.`,
    intervalDays: 1,
    // A show can need 30 requests and a movie about five, so one show or four movies fit a tick.
    batchLimit: 4,
    leaseSeconds: 120,
    async run({ cursor, signal, limit }) {
      const previous = cursor && typeof cursor === "object" ? cursor as Record<string, unknown> : {};
      const sum = { checked: count(previous.checked), failed: count(previous.failed) };
      const skip = new Set(Array.isArray(previous.skip) ? previous.skip.filter((item): item is string => typeof item === "string") : []);
      const account = await sources.account();
      signal.throwIfAborted();
      if (!account) return { outcome: "skipped", result: sum, reason: "TorBox is not configured, so links cannot be checked." };
      const name = (title: DueTitle) => `${title.media_type}:${title.tvdb_id}`;
      const due = (await sources.due(account, limit + skip.size, signal)).filter(title => !skip.has(name(title)));
      const batch = due[0]?.media_type === "series" ? due.slice(0, 1) : due.slice(0, limit).filter((title, index, all) => all.slice(0, index + 1).every(item => item.media_type === "movie"));
      for (const title of batch) {
        signal.throwIfAborted();
        // One unreadable title, such as one TheTVDB removed, must not stop the rest.
        try { await sources.check(account, title); sum.checked++; }
        catch { signal.throwIfAborted(); sum.failed++; skip.add(name(title)); }
      }
      if (!batch.length || skip.size > 100) return { outcome: "done", result: sum };
      return { outcome: "more", result: sum, cursor: { ...sum, skip: [...skip] } };
    },
  };
}

export function createLinkHistoryTask(sources: LinkCheckSources = defaultLinkCheckSources): MaintenanceTask {
  return {
    key: "saved-links.prune-history",
    name: "Clear old saved link history",
    description: `Removes the undo history of saved links after ${LINK_HISTORY_DAYS} days, and check results for titles that no longer have links.`,
    conditions: "Never touches saved links, blocked copies or TorBox downloads. Skipped when TorBox is not configured.",
    intervalDays: 7,
    batchLimit: 500,
    leaseSeconds: 60,
    async run({ cursor, signal, limit }) {
      const previous = cursor && typeof cursor === "object" ? cursor as Record<string, unknown> : {};
      const sum = { changes: count(previous.changes), titles: count(previous.titles) };
      const account = await sources.account();
      signal.throwIfAborted();
      if (!account) return { outcome: "skipped", result: sum, reason: "TorBox is not configured, so saved links cannot be checked." };
      const removed = await sources.prune(account, limit, signal);
      const next = { changes: sum.changes + count(removed.changes), titles: sum.titles + count(removed.titles) };
      return removed.more ? { outcome: "more", result: next, cursor: next } : { outcome: "done", result: next };
    },
  };
}

export const savedLinkCheckTask = createSavedLinkCheckTask();
export const linkHistoryTask = createLinkHistoryTask();
