import { getTvdbConfiguration } from "./config.ts";

interface CacheEntry<T = unknown> { value: T; freshUntil: number; staleUntil: number; touchedAt: number; }
interface CachePolicy { freshSeconds: number; staleSeconds: number; }

const CACHE_VERSION = "v1";
const CACHE_ORIGIN = "https://metadata-cache.novi.local";
const MAX_MEMORY_ENTRIES = 100;
const memory = new Map<string, CacheEntry>();
const pending = new Map<string, Promise<unknown>>();
const counters = { memoryHits: 0, edgeHits: 0, misses: 0, coalesced: 0, staleFallbacks: 0, writes: 0 };

export async function cachedTvdbValue<T>(path: string, loader: () => Promise<T>): Promise<T> {
  const key = cacheKey(path);
  const now = Date.now();
  let fallback: CacheEntry<T> | null = null;
  const local = memory.get(key) as CacheEntry<T> | undefined;
  if (local?.staleUntil && local.staleUntil > now) {
    local.touchedAt = now;
    if (local.freshUntil > now) { counters.memoryHits += 1; return local.value; }
    fallback = local;
  } else if (local) memory.delete(key);

  if (!fallback) {
    const edge = await readEdge<T>(key);
    if (edge && edge.staleUntil > now) {
      edge.touchedAt = now; memory.set(key, edge); prune();
      if (edge.freshUntil > now) { counters.edgeHits += 1; return edge.value; }
      fallback = edge;
    }
  }

  const existing = pending.get(key) as Promise<T> | undefined;
  if (existing) {
    counters.coalesced += 1;
    // Diagnostic: a shared in-flight request failed for a request that did not start it.
    try { return await existing; } catch (error) { console.warn(JSON.stringify({ event: "tvdb_coalesced_failure", path: path.slice(0, 200), error: error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 200) : "unknown", fallback: Boolean(fallback) })); if (fallback) { counters.staleFallbacks += 1; return fallback.value; } throw error; }
  }

  counters.misses += 1;
  const policy = policyFor(path);
  const refresh = loader().then(async (value) => {
    const writtenAt = Date.now();
    const entry: CacheEntry<T> = { value, freshUntil: writtenAt + policy.freshSeconds * 1000, staleUntil: writtenAt + policy.staleSeconds * 1000, touchedAt: writtenAt };
    memory.set(key, entry); prune(); counters.writes += 1;
    await writeEdge(key, entry, policy.staleSeconds);
    return value;
  }).finally(() => pending.delete(key));
  pending.set(key, refresh);
  try { return await refresh; } catch (error) { if (fallback) { counters.staleFallbacks += 1; return fallback.value; } throw error; }
}

export function getTvdbCacheStats() { return { strategy: "memory + edge cache", entries: memory.size, inFlight: pending.size, ...counters, policies: { discoveryMinutes: 30, searchMinutes: 15, titleHours: 12, translationDays: 7 } }; }

function policyFor(path: string): CachePolicy {
  if (/^(series|movies)\/filter\?/.test(path)) return { freshSeconds: 30 * 60, staleSeconds: 24 * 60 * 60 };
  if (path.startsWith("search?")) return { freshSeconds: 15 * 60, staleSeconds: 6 * 60 * 60 };
  if (path.includes("/translations/")) return { freshSeconds: 7 * 24 * 60 * 60, staleSeconds: 30 * 24 * 60 * 60 };
  if (path.includes("/episodes/")) return { freshSeconds: 12 * 60 * 60, staleSeconds: 7 * 24 * 60 * 60 };
  if (path.includes("/extended")) return { freshSeconds: 12 * 60 * 60, staleSeconds: 7 * 24 * 60 * 60 };
  return { freshSeconds: 60 * 60, staleSeconds: 24 * 60 * 60 };
}

function cacheKey(path: string) { const configuration = getTvdbConfiguration(); const scope = hash(`${configuration.apiKey || "unconfigured"}:${configuration.subscriberPin || ""}`); return `${CACHE_VERSION}:${scope}:${path}`; }
function requestFor(key: string) { return new Request(`${CACHE_ORIGIN}/${CACHE_VERSION}/${encodeURIComponent(key)}`, { method: "GET" }); }
async function readEdge<T>(key: string): Promise<CacheEntry<T> | null> { const cache = edgeCache(); if (!cache) return null; try { const response = await cache.match(requestFor(key)); if (!response?.ok) return null; const entry = await response.json() as CacheEntry<T>; return entry && typeof entry.freshUntil === "number" && typeof entry.staleUntil === "number" ? entry : null; } catch { return null; } }
async function writeEdge<T>(key: string, entry: CacheEntry<T>, staleSeconds: number) { const cache = edgeCache(); if (!cache) return; try { await cache.put(requestFor(key), Response.json(entry, { headers: { "cache-control": `public, max-age=${staleSeconds}`, "content-type": "application/json" } })); } catch { /* The memory cache remains active. */ } }
function edgeCache(): Cache | null { if (typeof caches === "undefined") return null; return (caches as unknown as { default?: Cache }).default ?? null; }
function prune() { if (memory.size <= MAX_MEMORY_ENTRIES) return; const remove = [...memory.entries()].sort((left, right) => left[1].touchedAt - right[1].touchedAt).slice(0, memory.size - MAX_MEMORY_ENTRIES); for (const [key] of remove) memory.delete(key); }
function hash(value: string) { let result = 2166136261; for (let index = 0; index < value.length; index += 1) { result ^= value.charCodeAt(index); result = Math.imul(result, 16777619); } return (result >>> 0).toString(36); }
