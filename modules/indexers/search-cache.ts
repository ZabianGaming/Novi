import type { NormalizedIndexerResult } from "./types.ts";

export const SEARCH_HIT_MS = 30 * 60_000, SEARCH_MISS_MS = 3 * 60_000, SEARCH_STALE_MS = 24 * 60 * 60_000;
const LEASE_MS = 15_000, ERROR_MS = 30_000;
/**
 * Rate-limit policy, mirrored by novi_finish_indexer_search. Hosted Novi shares
 * Cloudflare's outgoing IPs with other customers, so a provider can refuse a
 * request Novi itself never overused, and the refusal often clears within a
 * minute. Pause briefly, double on repeats, and forget old refusals.
 */
export const RATE_LIMIT_BASE_MS = 60_000, RATE_LIMIT_MAX_MS = 15 * 60_000, RATE_LIMIT_RESET_MS = 30 * 60_000, RETRY_AFTER_MAX_MS = 60 * 60_000;
export function rateLimitCooldownMs(failures: number, retryAfterMs?: number) {
  if (retryAfterMs && retryAfterMs > 0) return Math.min(retryAfterMs, RETRY_AFTER_MAX_MS);
  return Math.min(RATE_LIMIT_BASE_MS * 2 ** Math.min(Math.max(failures, 1) - 1, 4), RATE_LIMIT_MAX_MS);
}
export interface SearchEntry { results: NormalizedIndexerResult[]; checkedAt: number }
export interface SearchClaim { state: "fetch" | "hit" | "busy" | "cooldown" | "backoff"; entry: SearchEntry | null; token?: string; retryAt?: number }
export interface SearchFailure { status: number; retryAfterMs?: number; reason: string }
export interface SearchClaimRequest { provider: string; query: string; force: boolean }
export interface SearchFinishRequest { provider: string; query: string; token: string; results: NormalizedIndexerResult[] | null; failure: SearchFailure | null }
export interface SearchCacheStore {
  mode: "shared" | "temporary";
  claim(provider: string, query: string, force: boolean): Promise<SearchClaim>;
  finish(provider: string, query: string, token: string, results: NormalizedIndexerResult[] | null, failure: SearchFailure | null): Promise<number | undefined>;
  /** Optional batch forms: one round trip for every provider in a federated search. */
  claimMany?(requests: SearchClaimRequest[]): Promise<SearchClaim[]>;
  finishMany?(requests: SearchFinishRequest[]): Promise<Array<number | undefined>>;
}
export interface SearchRequest { provider: string; query: string; load: () => Promise<NormalizedIndexerResult[]>; force?: boolean; onResults?: (results: NormalizedIndexerResult[]) => void }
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
/**
 * Same-isolate coalescing plus database leases across isolates. No background refresh.
 * `many` claims every provider together and records every outcome together, so a
 * federated search costs two storage round trips instead of two per provider
 * (Workers Free allows 50 outgoing requests per request).
 */
export function createSearchCache(store: SearchCacheStore, now = Date.now, pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))) {
  const pending = new Map<string, Promise<CachedSearch>>();
  const claimAll = (requests: SearchClaimRequest[]) => !requests.length ? Promise.resolve([]) : store.claimMany ? store.claimMany(requests)
    : Promise.all(requests.map(request => store.claim(request.provider, request.query, request.force)));
  const finishAll = (requests: SearchFinishRequest[]) => !requests.length ? Promise.resolve([]) : store.finishMany ? store.finishMany(requests)
    : Promise.all(requests.map(request => store.finish(request.provider, request.query, request.token, request.results, request.failure)));
  const unavailable = (error: string): CachedSearch => ({ results: [], cache: "unavailable", error, mode: store.mode });

  async function run(requests: SearchRequest[]): Promise<CachedSearch[]> {
    const claims = await claimAll(requests.map(request => ({ provider: request.provider, query: request.query, force: Boolean(request.force) })));
    claims.forEach((claim, index) => { if (claim.state === "hit") notify(index, claim.entry!.results); });
    const batches = [loadClaimed(claims.flatMap((claim, index) => claim.state === "fetch" ? [index] : []))];
    // Another query can own a provider lease. Wait within the upstream deadline,
    // while requests with their own leases run and record outcomes independently.
    for (const delay of [1000, 2000, 3000, 2500]) {
      const busy = claims.flatMap((claim, index) => claim.state === "busy" ? [index] : []);
      if (!busy.length) break;
      await pause(delay);
      const retried = await claimAll(busy.map(index => ({ provider: requests[index].provider, query: requests[index].query, force: false }))).catch(() => null);
      if (!retried) break;
      busy.forEach((index, position) => {
        const claim = claims[index] = retried[position];
        if (claim.state === "hit") notify(index, claim.entry!.results);
      });
      batches.push(loadClaimed(busy.filter(index => claims[index].state === "fetch")));
    }
    const loads = new Map((await Promise.all(batches)).flat());
    return requests.map((_request, index) => {
      const claim = claims[index], load = loads.get(index);
      const usable = claim.entry && now() - claim.entry.checkedAt >= 0 && now() - claim.entry.checkedAt < SEARCH_STALE_MS ? claim.entry : null;
      if (claim.state === "hit") return { results: claim.entry!.results, checkedAt: claim.entry!.checkedAt, cache: "cached", mode: store.mode };
      if (!load) return { results: usable?.results ?? [], checkedAt: usable?.checkedAt, retryAt: claim.retryAt,
        cache: usable ? "stale" : "unavailable", error: claim.state === "cooldown" ? "Provider is cooling down after a rate limit." : claim.state === "busy" ? "Another search is in progress. Try again shortly." : "Provider recently failed; retrying is temporarily paused.", mode: store.mode };
      if (load.results) return { results: load.results, checkedAt: load.checkedAt, cache: "live", mode: store.mode };
      return { results: usable?.results ?? [], checkedAt: usable?.checkedAt, retryAt: load.retryAt, cache: usable ? "stale" : "unavailable", error: load.failure!.reason, attempted: true, mode: store.mode };
    });

    async function loadClaimed(indices: number[]) {
      const loads = await Promise.all(indices.map(async index => {
        const { provider, query, load } = requests[index];
        const token = claims[index].token!;
        try {
          const results = await load();
          notify(index, results);
          return { provider, query, token, results, failure: null, checkedAt: now() };
        }
        catch (error) { return { provider, query, token, results: null, failure: searchFailure(error), checkedAt: now() }; }
      }));
      // Finishing a batch on time protects its leases even while other providers are busy.
      const retries = await finishAll(loads).catch(() => [] as Array<number | undefined>);
      return loads.map((load, index) => [indices[index], { ...load, retryAt: retries[index] }] as const);
    }

    function notify(index: number, results: NormalizedIndexerResult[]) {
      if (!results.length) return;
      try { requests[index].onResults?.(results); } catch { /* Observing a result cannot fail the provider search. */ }
    }
  }

  function many(requests: SearchRequest[]): Promise<CachedSearch[]> {
    const output: Array<Promise<CachedSearch>> = [], fresh: SearchRequest[] = [], settle: Array<(value: CachedSearch) => void> = [];
    for (const request of requests) {
      const key = `${request.provider}:${request.query}`, existing = pending.get(key);
      if (existing) { output.push(existing); continue; }
      if (pending.size >= 256) { output.push(Promise.resolve(unavailable("Search capacity reached. Try again shortly."))); continue; }
      const work = new Promise<CachedSearch>(resolve => { settle.push(resolve); });
      pending.set(key, work); fresh.push(request); output.push(work);
      void work.finally(() => { if (pending.get(key) === work) pending.delete(key); }).catch(() => {});
    }
    if (fresh.length) run(fresh).then(results => results.forEach((result, index) => settle[index](result)),
      () => settle.forEach(resolve => resolve(unavailable("The search cache is temporarily unavailable."))));
    return Promise.all(output);
  }

  // Simultaneous callers for one key receive the same promise.
  const search = (provider: string, query: string, load: () => Promise<NormalizedIndexerResult[]>, force = false): Promise<CachedSearch> => {
    const key = `${provider}:${query}`, existing = pending.get(key);
    if (existing) return existing;
    const result = many([{ provider, query, load, force }]).then(([value]) => value);
    return pending.get(key) ?? result;
  };
  return Object.assign(search, { many });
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
        if (failure?.status === 429) {
          // A refusal long after the last cooldown starts the backoff again.
          if (state.cooldown + RATE_LIMIT_RESET_MS < stamp) state.failures = 0;
          state.failures++; state.cooldown = stamp + rateLimitCooldownMs(state.failures, failure.retryAfterMs);
        }
      }
      while (entries.size > 64) entries.delete(entries.keys().next().value!);
      return Math.max(state.cooldown, entries.get(key)?.retryAt ?? 0) || undefined;
    },
  };
}
