import { policyConnection } from "../settings/cloud-policy-store.ts";
import { localIndexerSearch, serverStoreConfigured } from "../deployment/server-store.ts";
import { createSearchCache, memorySearchCacheStore, type SearchCacheStore, type SearchClaim, type SearchClaimRequest, type SearchFinishRequest } from "./search-cache.ts";

const stores = new Map<string, ReturnType<typeof createSearchCache>>();
const memory = createSearchCache(memorySearchCacheStore());
/** Cache failures never turn a provider success into a search failure. */
export function providerSearchCache() {
  if (!serverStoreConfigured() || localIndexerSearch()) return memory;
  try {
    const { client, serverId } = policyConnection();
    const key = `${process.env.SUPABASE_URL}:${serverId}`;
    const existing = stores.get(key); if (existing) return existing;
    const temporary = memorySearchCacheStore(); let downUntil = 0, shared = true, batches = true;
    const prune = () => process.env.NOVI_DEPLOYMENT_ENVIRONMENT === "production";
    // Until 202611250001 is applied the batch functions are missing; use the single ones.
    const missingFunction = (error: unknown) => /PGRST202|42883|could not find the function|does not exist/i.test(`${(error as { code?: string })?.code ?? ""} ${(error as { message?: string })?.message ?? ""}`);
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
            p_prune: prune() }).abortSignal(AbortSignal.timeout(2500));
          if (error) throw error;
          return typeof data === "number" ? data : undefined;
        } catch {
          downUntil = Date.now() + 60_000; shared = false;
          const claim = await temporary.claim(provider, query, true);
          return claim.token ? temporary.finish(provider, query, claim.token, results, failure) : claim.retryAt;
        }
      },
      async claimMany(requests: SearchClaimRequest[]) {
        if (!batches || requests.length === 1) return Promise.all(requests.map(request => store.claim(request.provider, request.query, request.force)));
        if (Date.now() >= downUntil) {
          try {
            const { data, error } = await client.rpc("novi_claim_indexer_searches", { p_server: serverId, p_claims: requests })
              .abortSignal(AbortSignal.timeout(2500));
            if (error) throw error;
            if (!Array.isArray(data) || data.length !== requests.length) throw new Error("Invalid claim batch");
            shared = true; return data as SearchClaim[];
          } catch (error) {
            if (missingFunction(error)) { batches = false; return Promise.all(requests.map(request => store.claim(request.provider, request.query, request.force))); }
            downUntil = Date.now() + 60_000;
          }
        }
        shared = false;
        return Promise.all(requests.map(async request => {
          const claim = await temporary.claim(request.provider, request.query, request.force);
          return { ...claim, ...(claim.token ? { token: `temporary:${claim.token}` } : {}) };
        }));
      },
      async finishMany(requests: SearchFinishRequest[]) {
        const output: Array<number | undefined> = new Array(requests.length);
        const sharedRequests = requests.flatMap((request, index) => request.token.startsWith("temporary:") ? [] : [{ request, index }]);
        await Promise.all(requests.map(async (request, index) => {
          if (request.token.startsWith("temporary:")) output[index] = await temporary.finish(request.provider, request.query, request.token.slice(10), request.results, request.failure);
        }));
        if (!sharedRequests.length) return output;
        const single = () => Promise.all(sharedRequests.map(async ({ request, index }) => {
          output[index] = await store.finish(request.provider, request.query, request.token, request.results, request.failure);
        }));
        if (!batches || sharedRequests.length === 1) { await single(); return output; }
        try {
          const { data, error } = await client.rpc("novi_finish_indexer_searches", { p_server: serverId, p_prune: prune(), p_finishes: sharedRequests.map(({ request }) => ({
            provider: request.provider, query: request.query, token: request.token, results: request.results,
            status: request.failure?.status ?? null, retryMs: request.failure?.retryAfterMs ?? null,
          })) }).abortSignal(AbortSignal.timeout(2500));
          if (error) throw error;
          if (!Array.isArray(data) || data.length !== sharedRequests.length) throw new Error("Invalid finish batch");
          sharedRequests.forEach(({ index }, position) => { output[index] = typeof data[position] === "number" ? data[position] : undefined; });
          return output;
        } catch (error) {
          if (missingFunction(error)) { batches = false; await single(); return output; }
          downUntil = Date.now() + 60_000; shared = false;
          await Promise.all(sharedRequests.map(async ({ request, index }) => {
            const claim = await temporary.claim(request.provider, request.query, true);
            output[index] = claim.token ? await temporary.finish(request.provider, request.query, claim.token, request.results, request.failure) : claim.retryAt;
          }));
          return output;
        }
      },
    };
    const cache = createSearchCache(store);
    if (stores.size >= 8) stores.delete(stores.keys().next().value!);
    stores.set(key, cache); return cache;
  } catch { return memory; }
}
