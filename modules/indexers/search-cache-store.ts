import { policyConnection, cloudPolicyEnabled } from "../settings/cloud-policy-store.ts";
import { createSearchCache, memorySearchCacheStore, type SearchCacheStore, type SearchClaim } from "./search-cache.ts";

const stores = new Map<string, ReturnType<typeof createSearchCache>>();
const local = createSearchCache(memorySearchCacheStore());
/** Cache failures never turn a provider success into a search failure. */
export function providerSearchCache() {
  if (!cloudPolicyEnabled()) return local;
  try {
    const { client, serverId } = policyConnection();
    const key = `${process.env.SUPABASE_URL}:${serverId}`;
    const existing = stores.get(key); if (existing) return existing;
    const temporary = memorySearchCacheStore(); let downUntil = 0, shared = true;
    const store: SearchCacheStore = {
      get mode() { return shared ? "shared" : "temporary"; },
      async claim(provider, query, force) {
        if (Date.now() >= downUntil) {
          try {
            const { data, error } = await client.rpc("novi_claim_indexer_search", { p_server: serverId, p_provider: provider, p_query: query, p_force: force }).abortSignal(AbortSignal.timeout(2500));
            if (error || !data) throw error;
            shared = true; return data as SearchClaim;
          } catch { downUntil = Date.now() + 60_000; }
        }
        shared = false;
        const claim = await temporary.claim(provider, query, force);
        return { ...claim, ...(claim.token ? { token: `temporary:${claim.token}` } : {}) };
      },
      async finish(provider, query, token, results, failure) {
        if (token.startsWith("temporary:")) return temporary.finish(provider, query, token.slice(10), results, failure);
        try {
          const { data, error } = await client.rpc("novi_finish_indexer_search", { p_server: serverId, p_provider: provider, p_query: query, p_token: token,
            p_results: results, p_status: failure?.status ?? null, p_retry_ms: failure?.retryAfterMs ?? null,
            p_prune: process.env.NOVI_DEPLOYMENT_ENVIRONMENT === "production" }).abortSignal(AbortSignal.timeout(2500));
          if (error) throw error;
          return typeof data === "number" ? data : undefined;
        } catch {
          downUntil = Date.now() + 60_000; shared = false;
          const claim = await temporary.claim(provider, query, true);
          return claim.token ? temporary.finish(provider, query, claim.token, results, failure) : claim.retryAt;
        }
      },
    };
    const cache = createSearchCache(store);
    if (stores.size >= 8) stores.delete(stores.keys().next().value!);
    stores.set(key, cache); return cache;
  } catch { return local; }
}
