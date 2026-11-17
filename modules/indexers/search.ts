import { createHash } from "node:crypto";
import { IndexerClient, IndexerClientError } from "./client.ts";
import { resolveIndexerConfigurations, resolveNativeIndexers } from "./store.ts";
import { searchNativeIndexer, type NativeSearchInput, type NativeIndexer } from "./native.ts";
import type { NormalizedIndexerResult, IndexerConfiguration } from "./types.ts";
import { reportFailure } from "../observability/report-failure.ts";
import { providerSearchCache } from "./search-cache-store.ts";
import type { CachedSearch } from "./search-cache.ts";

const consecutiveFailures = new Map<string, number>();
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export interface SearchProviderStatus {
  id: string; name: string; status: "ok" | "failed"; resultCount: number; reason?: string;
  cache?: CachedSearch["cache"]; checkedAt?: number; retryAt?: number; cacheMode?: "shared" | "temporary";
}
export interface FederatedSearchResponse { results: NormalizedIndexerResult[]; providers: SearchProviderStatus[] }

export async function searchConfiguredIndexers(query: string, context: Omit<NativeSearchInput, "query"> = {}, configuration?: [IndexerConfiguration[], NativeIndexer[]], options: { force?: boolean } = {}): Promise<FederatedSearchResponse> {
  const [configured, native] = configuration ?? await Promise.all([resolveIndexerConfigurations(), resolveNativeIndexers()]);
  const indexers = configured.filter(indexer => indexer.enabled).sort((a,b) => a.priority-b.priority);
  const nativeIndexers = native.filter(indexer => indexer.enabled).sort((a,b) => a.priority-b.priority);
  if (!indexers.length && !nativeIndexers.length) throw new IndexerClientError("No indexers are enabled.", "indexers_not_configured", 503);
  const cache = providerSearchCache(), client = new IndexerClient();
  const normalized = query.normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase();
  const searches = await Promise.all([
    ...nativeIndexers.map(async indexer => {
      // IMDb-based 1337x is a Torrentio request. The full Torrentio response
      // already includes it, so avoid a second call to the same upstream.
      if (indexer.id === "1337x" && /^tt\d{7,10}$/.test(context.imdbId ?? "") && nativeIndexers.some(item => item.id === "torrentio"))
        return { indexer, cached: { results: [], cache: "cached", mode: "temporary" } as CachedSearch, included: true };
      const family = indexer.id === "1337x" && context.imdbId ? "torrentio" : indexer.id;
      const metadataSearch = family === "torrentio" && context.imdbId;
      const key = digest({ v: 1, provider: indexer.id, query: metadataSearch ? "" : normalized, imdbId: context.imdbId ?? null,
        mediaType: context.mediaType ?? null, season: context.season ?? null, episode: context.episode ?? null });
      const cached = await cache(digest({ native: family }), key, async () => {
        const controller = new AbortController(), timer = setTimeout(() => controller.abort(),8000);
        try { return await searchNativeIndexer(indexer,{query,...context},controller.signal); } finally { clearTimeout(timer); }
      }, options.force);
      return { indexer, cached, included: false };
    }),
    ...indexers.map(async indexer => {
      // Credentials participate only in opaque hashes, never cache table keys or diagnostics.
      const provider = digest({ endpoint: indexer.baseUrl, credential: indexer.apiKey, private: indexer.allowPrivateAddress });
      const key = digest({ v: 1, configuration: indexer, query: normalized, context });
      const cached = await cache(provider,key,async () => {
        const controller = new AbortController(), timer = setTimeout(() => controller.abort(),8000);
        try { return await client.search(indexer,query,controller.signal); } finally { clearTimeout(timer); }
      },options.force);
      return { indexer, cached, included: false };
    }),
  ]);
  await Promise.all(searches.map(({indexer,cached}) => {
    if (!cached.error) { consecutiveFailures.delete(indexer.id); return; }
    if (!cached.attempted) return;
    const count = (consecutiveFailures.get(indexer.id) ?? 0)+1;
    if (consecutiveFailures.size >= 256) consecutiveFailures.delete(consecutiveFailures.keys().next().value!);
    consecutiveFailures.set(indexer.id,count);
    if (count < 3) return;
    return reportFailure({ code: "indexer.failing", category: "indexers", severity: "warning", message: `${indexer.name} failed ${count} searches in a row.`,
      subject: indexer.name, detail: { consecutiveFailures: count, reason: cached.error } });
  }));
  return {
    results: searches.flatMap(({cached}) => cached.results).sort((a,b) => (b.seeders??0)-(a.seeders??0)),
    providers: searches.map(({indexer,cached,included}) => ({ id: indexer.id, name: indexer.name, status: cached.error ? "failed" : "ok", resultCount: cached.results.length,
      ...(included ? { reason: "Included in Torrentio results." } : { cache: cached.cache, checkedAt: cached.checkedAt, retryAt: cached.retryAt, cacheMode: cached.mode }),
      ...(cached.error ? { reason: cached.error } : {}) })),
  };
}
