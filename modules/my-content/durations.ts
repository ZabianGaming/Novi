/**
 * Video runtimes for My Content. TorBox only reports a runtime when a stream is
 * prepared, so each video is looked up once and kept: in memory for this
 * isolate and in the Workers edge cache for 30 days (a file never changes length).
 */
const EDGE_ORIGIN = "https://novi-cache.internal";
const EDGE_VERSION = "my-content-duration-v1";
const KEEP_SECONDS = 30 * 24 * 60 * 60;
const RETRY_UNKNOWN_MS = 10 * 60_000;
const CONCURRENCY = 4;
/** The list waits this long for new lookups; slower ones fill in on a later load. */
const WAIT_MS = 6_000;

const known = new Map<string, number>();
const unknownUntil = new Map<string, number>();
const pending = new Map<string, Promise<number | null>>();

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

function lookupOne(scope: string, target: DurationTarget, lookup: DurationLookup): Promise<number | null> {
  const key = `${scope}:${target.webId}:${target.fileId}`;
  const existing = pending.get(key); if (existing) return existing;
  const request = (async () => {
    const edge = await readEdge(key);
    if (edge) { known.set(key, edge); return edge; }
    const seconds = await lookup(target.webId, target.fileId).catch(() => null);
    if (seconds) { known.set(key, seconds); await writeEdge(key, seconds); }
    else unknownUntil.set(key, Date.now() + RETRY_UNKNOWN_MS);
    return seconds;
  })().finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

/** Runtimes by `webId:fileId`; videos still being looked up after the wait are left out. */
export async function videoDurations(scope: string, targets: DurationTarget[], lookup: DurationLookup, waitMs = WAIT_MS): Promise<Map<string, number>> {
  const result = new Map<string, number>(); const queue: DurationTarget[] = [];
  const now = Date.now();
  for (const target of targets) {
    const id = `${target.webId}:${target.fileId}`, key = `${scope}:${id}`;
    const seconds = known.get(key);
    if (seconds) result.set(id, seconds);
    else if ((unknownUntil.get(key) ?? 0) <= now) queue.push(target);
  }
  if (!queue.length) return result;
  const work = (async () => {
    const workers = Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
      for (let target = queue.shift(); target; target = queue.shift()) {
        const seconds = await lookupOne(scope, target, lookup);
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

/** Test helper: forget everything this isolate remembers. */
export function resetVideoDurations() { known.clear(); unknownUntil.clear(); pending.clear(); }
