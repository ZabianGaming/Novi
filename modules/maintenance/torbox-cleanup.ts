import type { MaintenanceTask } from "./tasks.ts";
import { maintenanceConnection, maintenanceResult } from "./store.ts";
import type { TorBoxDownload } from "../torbox/client.ts";

/**
 * Removes TorBox torrents that Novi added for playback and nothing uses any more.
 * The account listing is downloaded and parsed on every cold acquisition, so
 * unused torrents slowly push requests past Workers Free's CPU limit.
 *
 * Only torrents Novi recorded when it added them (novi_torbox_added_torrents,
 * migration 202611250002) are considered. Torrents added in TorBox itself,
 * through Novi's manual TorBox page, for saved versions or for audiobooks are
 * never recorded and never removed. A recorded torrent is removed only when all
 * of these hold:
 * - Novi recorded it at least 14 days ago;
 * - TorBox still lists it with the same hash, and TorBox's creation time shows
 *   Novi created it (a torrent already in the account when Novi re-added it
 *   predates the record; its record is dropped and the torrent is kept);
 * - it is finished, not AirLocked, not a saved version, default source or
 *   referenced season pack, and no account is part-way through it or watched
 *   it in the last 30 days.
 * Single-episode torrents a verified season pack superseded (migration
 * 202612010001) skip the age wait, and their progress protects them for a day only.
 * Each batch re-lists TorBox and re-reads the protections before removing.
 */
export const TORBOX_CLEANUP_MIN_AGE_DAYS = 14;
export const TORBOX_CLEANUP_RECENT_WATCH_DAYS = 30;
/** TorBox's creation time may trail Novi's record slightly; a larger gap means the torrent was already there. */
const CREATION_TOLERANCE_MS = 10 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

interface Candidate { torrentId: number; hash: string | null; addedAt: string }
export interface TorBoxCleanupPlan { candidates: Candidate[]; protectedHashes: string[]; protectedTorrentIds: number[] }
export interface TorBoxCleanupSources {
  /** The TorBox account scope the records belong to; null when TorBox is not configured. */
  account(): Promise<string | null>;
  /** A complete, fresh account listing; throws when TorBox cannot list it all. */
  listing(): Promise<TorBoxDownload[]>;
  plan(account: string, cutoff: Date, watchedSince: Date, signal: AbortSignal): Promise<TorBoxCleanupPlan>;
  remove(torrentId: number): Promise<void>;
  forget(account: string, torrentIds: number[], signal: AbortSignal): Promise<number>;
  now?(): number;
}

type Totals = { removed: number; forgotten: number; batches: number };
const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
function totals(cursor: unknown): Totals {
  const value = cursor && typeof cursor === "object" ? cursor as Record<string, unknown> : {};
  return { removed: count(value.removed), forgotten: count(value.forgotten), batches: count(value.batches) };
}

/** Which records to act on; exported for tests. */
export function torboxCleanupDecisions(plan: TorBoxCleanupPlan, downloads: TorBoxDownload[]) {
  const byId = new Map(downloads.map(download => [download.id, download]));
  const protectedHashes = new Set(plan.protectedHashes.map(hash => hash.toLowerCase()));
  const protectedIds = new Set(plan.protectedTorrentIds);
  const remove: number[] = [], forget: number[] = [];
  let kept = 0;
  for (const candidate of plan.candidates) {
    const download = byId.get(candidate.torrentId);
    if (!download) { forget.push(candidate.torrentId); continue; }
    const hash = download.hash?.toLowerCase() ?? null;
    if (candidate.hash && hash && candidate.hash !== hash) { forget.push(candidate.torrentId); continue; }
    const created = download.createdAt ? Date.parse(download.createdAt) : NaN, added = Date.parse(candidate.addedAt);
    // Without both times Novi cannot prove it created this torrent, so it is kept.
    if (!Number.isFinite(created) || !Number.isFinite(added)) { kept++; continue; }
    if (created < added - CREATION_TOLERANCE_MS) { forget.push(candidate.torrentId); continue; }
    if (download.airlocked || !download.ready || protectedIds.has(download.id) || (hash && protectedHashes.has(hash))) { kept++; continue; }
    remove.push(download.id);
  }
  return { remove, forget, kept };
}

export const defaultTorBoxCleanupSources: TorBoxCleanupSources = {
  async account() {
    const { getTorBoxConfiguration } = await import("../torbox/config.ts");
    if (!getTorBoxConfiguration().configured) return null;
    return (await import("../acquisition/version-store.ts")).versionAccountScope();
  },
  async listing() { const { TorBoxClient } = await import("../torbox/client.ts"); return new TorBoxClient().listDownloads(); },
  async plan(account, cutoff, watchedSince, signal) {
    const { client, serverId } = maintenanceConnection();
    const value = await maintenanceResult(() => client.rpc("novi_torbox_cleanup_plan", { p_server: serverId, p_account: account,
      p_cutoff: cutoff.toISOString(), p_watched_since: watchedSince.toISOString(), p_limit: 1000 }).abortSignal(signal)) as Partial<TorBoxCleanupPlan> | null;
    return { candidates: Array.isArray(value?.candidates) ? value.candidates : [], protectedHashes: Array.isArray(value?.protectedHashes) ? value.protectedHashes : [],
      protectedTorrentIds: Array.isArray(value?.protectedTorrentIds) ? value.protectedTorrentIds.map(Number) : [] };
  },
  async remove(torrentId) { const { TorBoxClient } = await import("../torbox/client.ts"); await new TorBoxClient().deleteTorrent(torrentId); },
  async forget(account, torrentIds, signal) {
    if (!torrentIds.length) return 0;
    const { client, serverId } = maintenanceConnection();
    return count(await maintenanceResult(() => client.rpc("novi_forget_torbox_added_torrents", { p_server: serverId, p_account: account, p_torrent_ids: torrentIds }).abortSignal(signal)));
  },
};

export function createTorBoxCleanupTask(sources: TorBoxCleanupSources = defaultTorBoxCleanupSources): MaintenanceTask {
  return {
    key: "torbox.remove-unused",
    name: "Remove unused TorBox downloads",
    description: "Removes torrents Novi added to TorBox for playback once nothing uses them. Torrents added outside Novi are never touched.",
    conditions: `Only torrents Novi recorded adding at least ${TORBOX_CLEANUP_MIN_AGE_DAYS} days ago, that TorBox shows Novi created, and that are finished. Keeps AirLocked torrents, saved versions, default sources, referenced season packs, and anything part-way watched or watched in the last ${TORBOX_CLEANUP_RECENT_WATCH_DAYS} days. Single episodes replaced by a season pack are removed at the next run unless watched in the last day. Needs a complete TorBox listing; never runs on an empty one.`,
    intervalDays: 7,
    // Each removal is one TorBox request; Workers Free allows 50 per invocation.
    batchLimit: 25,
    leaseSeconds: 120,
    async run({ cursor, signal, limit }) {
      const sum = totals(cursor);
      const account = await sources.account();
      signal.throwIfAborted();
      if (!account) return { outcome: "skipped", result: sum, reason: "TorBox is not configured." };
      const downloads = await sources.listing();
      signal.throwIfAborted();
      if (!downloads.length) return { outcome: "skipped", result: sum, reason: "TorBox listed no torrents; nothing is removed on an empty listing." };
      const now = sources.now?.() ?? Date.now();
      const plan = await sources.plan(account, new Date(now - TORBOX_CLEANUP_MIN_AGE_DAYS * DAY_MS), new Date(now - TORBOX_CLEANUP_RECENT_WATCH_DAYS * DAY_MS), signal);
      const decisions = torboxCleanupDecisions(plan, downloads);
      const batch = decisions.remove.slice(0, Math.max(0, limit));
      const removed: number[] = [];
      try {
        for (const torrentId of batch) {
          signal.throwIfAborted();
          await sources.remove(torrentId);
          removed.push(torrentId);
        }
      } finally {
        // Forget what was removed even when a later removal fails, so a retry never re-counts it.
        if (removed.length || decisions.forget.length) await sources.forget(account, [...decisions.forget, ...removed], signal);
      }
      const next: Totals = { removed: sum.removed + removed.length, forgotten: sum.forgotten + decisions.forget.length, batches: sum.batches + 1 };
      const result = { ...next, kept: decisions.kept, listed: downloads.length };
      return decisions.remove.length > batch.length ? { outcome: "more", result, cursor: next } : { outcome: "done", result };
    },
  };
}

export const torboxCleanupTask = createTorBoxCleanupTask();
