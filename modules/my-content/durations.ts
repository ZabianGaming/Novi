/**
 * Video runtimes for My Content. TorBox only reports a runtime when a stream is
 * prepared, so each video is looked up once and recorded permanently in
 * Supabase (see duration-store.ts). Memory keeps them for this isolate; while
 * Supabase is unreachable, runtimes still come from TorBox and stay in memory.
 */
import type { DurationStore } from "./duration-store.ts";

const RETRY_UNKNOWN_MS = 10 * 60_000;
const STORE_RETRY_MS = 5 * 60_000;
const PRUNE_CHECK_MS = 6 * 60 * 60_000;
const CONCURRENCY = 4;
/** The list waits this long for new lookups; slower ones fill in on a later load. */
const WAIT_MS = 6_000;

const known = new Map<string, number>();
const unknownUntil = new Map<string, number>();
const pending = new Map<string, Promise<number | null>>();
let storeDownUntil = 0;
let nextPruneCheck = 0;

export type DurationLookup = (webId: number, fileId: number) => Promise<number | null>;
interface DurationTarget { webId: number; fileId: number }

const storeUsable = (store: DurationStore | null): store is DurationStore => Boolean(store) && storeDownUntil <= Date.now();
function storeFailed() { storeDownUntil = Date.now() + STORE_RETRY_MS; }

async function record(id: string, seconds: number, store: DurationStore | null) {
  if (!storeUsable(store)) return;
  try { await store.write(id, seconds); } catch { storeFailed(); }
}

function lookupOne(scope: string, target: DurationTarget, lookup: DurationLookup, store: DurationStore | null): Promise<number | null> {
  const id = `${target.webId}:${target.fileId}`, key = `${scope}:${id}`;
  const existing = pending.get(key); if (existing) return existing;
  const request = (async () => {
    const seconds = await lookup(target.webId, target.fileId).catch(() => null);
    if (seconds) { known.set(key, seconds); await record(id, seconds, store); }
    else unknownUntil.set(key, Date.now() + RETRY_UNKNOWN_MS);
    return seconds;
  })().finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

/** Runtimes by `webId:fileId`; videos still being looked up after the wait are left out. */
export async function videoDurations(scope: string, targets: DurationTarget[], lookup: DurationLookup, waitMs = WAIT_MS, store: DurationStore | null = null): Promise<Map<string, number>> {
  const result = new Map<string, number>(); let queue: DurationTarget[] = [];
  const now = Date.now();
  for (const target of targets) {
    const id = `${target.webId}:${target.fileId}`, key = `${scope}:${id}`;
    const seconds = known.get(key);
    if (seconds) result.set(id, seconds);
    else if ((unknownUntil.get(key) ?? 0) <= now) queue.push(target);
  }
  if (queue.length && storeUsable(store)) {
    try {
      const recorded = await store.read(queue.map((target) => `${target.webId}:${target.fileId}`));
      for (const [id, seconds] of recorded) { known.set(`${scope}:${id}`, seconds); result.set(id, seconds); }
      queue = queue.filter((target) => !recorded.has(`${target.webId}:${target.fileId}`));
    } catch { storeFailed(); }
  }
  if (!queue.length) return result;
  const work = (async () => {
    const workers = Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
      for (let target = queue.shift(); target; target = queue.shift()) {
        const seconds = await lookupOne(scope, target, lookup, store);
        if (seconds) result.set(`${target.webId}:${target.fileId}`, seconds);
      }
    });
    await Promise.all(workers);
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([work, new Promise((resolve) => { timer = setTimeout(resolve, waitMs); })]);
  clearTimeout(timer);
  return new Map(result);
}

/** Whether scheduled maintenance (modules/maintenance) runs the cleanup for this deployment. */
export type CleanupOwnership = () => Promise<boolean>;
const scheduledMaintenanceOwnsCleanup: CleanupOwnership = async () =>
  (await import("../maintenance/trigger.ts")).maintenanceOwnsMyContentCleanup().catch(() => false);

/**
 * Previous page-load cleanup of recorded runtimes for videos that left My Content,
 * kept for deployments where scheduled maintenance ("Clean obsolete My Content
 * records") has not taken over. `keep` must be the complete current list. Supabase
 * allows one run per 30 days per server; this isolate asks at most every six hours.
 * Returns rows removed, or null when skipped.
 */
export async function pruneVideoDurations(keep: string[], store: DurationStore | null, scheduled: CleanupOwnership = scheduledMaintenanceOwnsCleanup): Promise<number | null> {
  if (!keep.length || !storeUsable(store) || Date.now() < nextPruneCheck) return null;
  nextPruneCheck = Date.now() + PRUNE_CHECK_MS;
  if (await scheduled()) return null;
  try { return await store.prune(keep); } catch { storeFailed(); return null; }
}

/** Test helper: forget everything this isolate remembers. */
export function resetVideoDurations() { known.clear(); unknownUntil.clear(); pending.clear(); storeDownUntil = 0; nextPruneCheck = 0; }
