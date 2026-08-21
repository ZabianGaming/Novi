import { IndexerClient, IndexerClientError } from "./client";
import { resolveIndexerConfigurations } from "./store";
import type { NormalizedIndexerResult } from "./types";

export interface FederatedSearchResponse {
  results: NormalizedIndexerResult[];
  providers: Array<{ id: string; name: string; status: "ok" | "failed"; resultCount: number; reason?: string }>;
}

export async function searchConfiguredIndexers(query: string): Promise<FederatedSearchResponse> {
  const indexers = (await resolveIndexerConfigurations()).filter((indexer) => indexer.enabled).sort((a, b) => a.priority - b.priority);
  if (!indexers.length) throw new IndexerClientError("No indexers are configured.", "indexers_not_configured", 503);

  const client = new IndexerClient();
  const searches = await Promise.all(indexers.map(async (indexer) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const results = await client.search(indexer, query, controller.signal);
      return { indexer, results, error: null };
    } catch (error) {
      return { indexer, results: [] as NormalizedIndexerResult[], error: error instanceof Error ? error.message : "Indexer search failed." };
    } finally {
      clearTimeout(timeout);
    }
  }));

  return {
    results: searches.flatMap(({ results }) => results).sort((a, b) => (b.seeders ?? 0) - (a.seeders ?? 0)),
    providers: searches.map(({ indexer, results, error }) => ({
      id: indexer.id,
      name: indexer.name,
      status: error ? "failed" as const : "ok" as const,
      resultCount: results.length,
      ...(error ? { reason: error } : {}),
    })),
  };
}
