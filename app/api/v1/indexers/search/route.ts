import { IndexerClientError } from "@/modules/indexers/client";
import { searchConfiguredIndexers } from "@/modules/indexers/search";
import { policyStorageResponse } from "@/modules/settings/cloud-policy-store";
import { problemFor } from "@/modules/http/problem";
const problem = problemFor("Indexer search error");

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams.get("query")?.trim() ?? "";
  if (query.length < 2 || query.length > 160) return problem(400, "invalid_query", "Search queries must contain between 2 and 160 characters.");

  try {
    const response = await searchConfiguredIndexers(query);
    const results = response.results.map((result) => { const sanitized = { ...result }; delete sanitized.sourceUrl; return sanitized; });
    return Response.json({ ...response, results }, { headers: { "cache-control": "private, max-age=60" } });
  } catch (error) {
    const storage = policyStorageResponse(error); if (storage) return storage;
    if (error instanceof IndexerClientError) return problem(error.status, error.code, error.message);
    return problem(502, "indexer_search_unavailable", "Indexer search is currently unavailable.");
  }
}

