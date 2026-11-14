/**
 * Video runtimes for My Content. TorBox only reports a runtime when a stream is
 * prepared, so each video is looked up once and recorded permanently in
 * Supabase (see duration-store.ts). Memory keeps them for this isolate. Until the
 * runtime migration has run, or while Supabase is unreachable, the Workers edge
 * cache stands in for 30 days.
 */
import type { DurationStore } from "./duration-store.ts";

const EDGE_ORIGIN = "https://novi-cache.internal";
const EDGE_VERSION = "my-content-duration-v1";
const KEEP_SECONDS = 30 * 24 * 60 * 60;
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

function edgeCache(): Cache | null { if (typeof caches === "undefined") return null; return (caches as unknown as { default?: Cache }).default ?? null; }
function edgeRequest(key: string) { return new Request(`${EDGE_ORIGIN}/${EDGE_VERSION}/${encodeURIComponent(key)}`, { method: "GET" }); }
async function readEdge(key: string): Promise<number | null> {
  const cache = edgeCache(); if (!cache) return null;
  try { const response = await cache.match(edgeRequest(key)); const seconds = response?.ok ? (await response.json() as { seconds?: unknown }).seconds : null; return typeof seconds === "number" && seconds > 0 ? seconds : null; } catch { return null; }
}
async function writeEdge(key: string, seconds: number) {
  const cache = edgeCache(); if (!cache) return;
  try { await cache.put(edgeRequest(key), Response.json({ seconds }, { headers: { "cache-control": `public, max-age=${KEEP_SECONDS}` } })); } catch { /* memory still has it */ }
}

const storeUsable = (store: DurationStore | null): store is DurationStore => Boolean(store) && storeDownUntil <= Date.now();
function storeFailed() { storeDownUntil = Date.now() + STORE_RETRY_MS; }

async function remember(scope: string, id: string, seconds: number, store: DurationStore | null) {
  if (storeUsable(store)) {
    try { await store.write(id, seconds); return; } catch { storeFailed(); }
  }
  await writeEdge(`${scope}:${id}`, seconds);
}

function lookupOne(scope: string, target: DurationTarget, lookup: DurationLookup, store: DurationStore | null): Promise<number | null> {
  const id = `${target.webId}:${target.fileId}`, key = `${scope}:${id}`;
  const existing = pending.get(key); if (existing) return existing;
  const request = (async () => {
    if (!storeUsable(store)) {
      const edge = await readEdge(key);
      if (edge) { known.set(key, edge); return edge; }
    }
    const seconds = await lookup(target.webId, target.fileId).catch(() => null);
    if (seconds) { known.set(key, seconds); await remember(scope, id, seconds, store); }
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

/**
 * Monthly cleanup of recorded runtimes for videos that left My Content. `keep` must be
 * the complete current list. Supabase allows one run per 30 days per server; this
 * isolate asks at most every six hours. Returns rows removed, or null when skipped.
 */
export async function pruneVideoDurations(keep: string[], store: DurationStore | null): Promise<number | null> {
  if (!keep.length || !storeUsable(store) || Date.now() < nextPruneCheck) return null;
  nextPruneCheck = Date.now() + PRUNE_CHECK_MS;
  try { return await store.prune(keep); } catch { storeFailed(); return null; }
}

/** Test helper: forget everything this isolate remembers. */
export function resetVideoDurations() { known.clear(); unknownUntil.clear(); pending.clear(); storeDownUntil = 0; nextPruneCheck = 0; }
