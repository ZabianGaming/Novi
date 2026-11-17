import type { NormalizedIndexerResult } from "./types.ts";

export const SEARCH_HIT_MS = 30 * 60_000, SEARCH_MISS_MS = 3 * 60_000, SEARCH_STALE_MS = 24 * 60 * 60_000;
const LEASE_MS = 15_000, ERROR_MS = 30_000;
export interface SearchEntry { results: NormalizedIndexerResult[]; checkedAt: number }
export interface SearchClaim { state: "fetch" | "hit" | "busy" | "cooldown" | "backoff"; entry: SearchEntry | null; token?: string; retryAt?: number }
export interface SearchFailure { status: number; retryAfterMs?: number; reason: string }
export interface SearchCacheStore {
  mode: "shared" | "temporary";
  claim(provider: string, query: string, force: boolean): Promise<SearchClaim>;
  finish(provider: string, query: string, token: string, results: NormalizedIndexerResult[] | null, failure: SearchFailure | null): Promise<number | undefined>;
}
export interface CachedSearch {
  results: NormalizedIndexerResult[]; cache: "live" | "cached" | "stale" | "unavailable";
  checkedAt?: number; retryAt?: number; error?: string; attempted?: boolean; mode: SearchCacheStore["mode"];
}
export function searchFailure(error: unknown): SearchFailure {
  const value = error as { status?: number; retryAfterMs?: number; name?: string; message?: string; code?: string };
  const timedOut = ["AbortError", "TimeoutError"].includes(value?.name ?? "") || value?.code === "indexer_timeout";
  const status = value?.status === 429 ? 429 : Number(value?.message?.match(/HTTP (\d{3})/)?.[1] ?? value?.status ?? 502);
  return { status, retryAfterMs: value?.retryAfterMs, reason: timedOut ? "Search timed out." : `Provider request failed (HTTP ${Number.isInteger(status) ? status : 502}).` };
}
/** Same-isolate coalescing plus database leases across isolates. No background refresh. */
export function createSearchCache(store: SearchCacheStore, now = Date.now, pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))) {
  const pending = new Map<string, Promise<CachedSearch>>();
  return function search(provider: string, query: string, load: () => Promise<NormalizedIndexerResult[]>, force = false): Promise<CachedSearch> {
    const key = `${provider}:${query}`, existing = pending.get(key);
    if (existing) return existing;
    if (pending.size >= 256) return Promise.resolve({ results: [], cache: "unavailable", error: "Search capacity reached. Try again shortly.", mode: store.mode });
    const work = (async (): Promise<CachedSearch> => {
      let claim = await store.claim(provider, query, force);
      // Another query can own this provider lease. Wait within the upstream deadline,
      // then expose a short retry instead of launching a competing provider request.
      for (const delay of [1000, 2000, 3000, 2500]) {
        if (claim.state !== "busy") break;
        await pause(delay); claim = await store.claim(provider, query, false);
      }
      const usable = claim.entry && now() - claim.entry.checkedAt >= 0 && now() - claim.entry.checkedAt < SEARCH_STALE_MS ? claim.entry : null;
      if (claim.state === "hit") return { results: claim.entry!.results, checkedAt: claim.entry!.checkedAt, cache: "cached", mode: store.mode };
      if (claim.state !== "fetch") return { results: usable?.results ?? [], checkedAt: usable?.checkedAt, retryAt: claim.retryAt,
        cache: usable ? "stale" : "unavailable", error: claim.state === "cooldown" ? "Provider is cooling down after a rate limit." : claim.state === "busy" ? "Another search is in progress. Try again shortly." : "Provider recently failed; retrying is temporarily paused.", mode: store.mode };
      try {
        const results = await load(), checkedAt = now();
        await store.finish(provider, query, claim.token!, results, null);
        return { results, checkedAt, cache: "live", mode: store.mode };
      } catch (error) {
        const failure = searchFailure(error);
        const retryAt = await store.finish(provider, query, claim.token!, null, failure);
        return { results: usable?.results ?? [], checkedAt: usable?.checkedAt, retryAt, cache: usable ? "stale" : "unavailable", error: failure.reason, attempted: true, mode: store.mode };
      }
    })();
    pending.set(key, work);
    void work.finally(() => { if (pending.get(key) === work) pending.delete(key); }).catch(() => {});
    return work;
  };
}

/** Bounded fallback for local installs or an unapplied/unavailable shared store. */
export function memorySearchCacheStore(now = Date.now): SearchCacheStore {
  const entries = new Map<string, SearchEntry & { retryAt?: number }>();
  const providers = new Map<string, { token?: string; leaseUntil: number; cooldown: number; failures: number }>();
  let sequence = 0;
  return {
    mode: "temporary",
    async claim(provider, query, force) {
      const stamp = now(), key = `${provider}:${query}`, entry = entries.get(key) ?? null;
      if (entry && stamp >= entry.checkedAt && stamp - entry.checkedAt < (force ? 60_000 : entry.results.length ? SEARCH_HIT_MS : SEARCH_MISS_MS)) return { state: "hit", entry };
      const state = providers.get(provider) ?? { leaseUntil: 0, cooldown: 0, failures: 0 };
      if (state.cooldown > stamp) return { state: "cooldown", entry, retryAt: state.cooldown };
      if ((entry?.retryAt ?? 0) > stamp) return { state: "backoff", entry, retryAt: entry!.retryAt };
      if (state.leaseUntil > stamp) return { state: "busy", entry, retryAt: state.leaseUntil };
      // Do not evict live leases or cooldowns to admit more upstream traffic.
      for (const [id, previous] of providers) if (providers.size >= 256 && previous.leaseUntil <= stamp && previous.cooldown <= stamp) providers.delete(id);
      if (!providers.has(provider) && providers.size >= 256) return { state: "busy", entry, retryAt: stamp + ERROR_MS };
      const token = String(++sequence); providers.set(provider, { ...state, token, leaseUntil: stamp + LEASE_MS });
      return { state: "fetch", entry, token };
    },
    async finish(provider, query, token, results, failure) {
      const state = providers.get(provider), stamp = now(), key = `${provider}:${query}`;
      if (!state || state.token !== token || state.leaseUntil <= stamp) return undefined;
      state.leaseUntil = 0; state.token = undefined;
      if (results) {
        state.failures = 0; state.cooldown = 0;
        if (new TextEncoder().encode(JSON.stringify(results)).byteLength <= 256 * 1024) { entries.delete(key); entries.set(key, { results, checkedAt: stamp }); }
      } else {
        const retryAt = stamp + ERROR_MS;
        const old = entries.get(key); entries.delete(key); entries.set(key, { ...(old ?? { results: [], checkedAt: -1e15 }), retryAt });
        if (failure?.status === 429) { state.failures++; state.cooldown = stamp + (failure.retryAfterMs ?? Math.min(5 * 60_000 * 2 ** Math.min(state.failures - 1, 4), 60 * 60_000)); }
      }
      while (entries.size > 64) entries.delete(entries.keys().next().value!);
      return Math.max(state.cooldown, entries.get(key)?.retryAt ?? 0) || undefined;
    },
  };
}
