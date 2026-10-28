import { PreparationCache } from "./preparation-cache.ts";
import { searchConfiguredIndexers, type FederatedSearchResponse } from "../indexers/search";
import { resolveIndexerConfigurations, resolveNativeIndexers } from "../indexers/store";
import type { AcquisitionInput } from "./service";

const prepared = new PreparationCache<FederatedSearchResponse>();

/** Cache raw discovery only; playback always reranks and checks TorBox/device state. */
export async function searchWatchReleases(input: AcquisitionInput, query: string, prepare = false, onSearch?: () => void) {
  const context = { imdbId: input.imdbId, mediaType: input.mediaType, season: input.season, episode: input.episode };
  const configuration = await Promise.all([resolveIndexerConfigurations(), resolveNativeIndexers()]);
  // Fingerprint changes invalidate cached server-only acquisition references.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([process.env.SUPABASE_URL, process.env.NOVI_SERVER_ID, configuration])));
  const scope = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  const key = JSON.stringify([scope, input.userId, input.tvdbId, query, context]);
  const result = await prepared.run(key, () => { onSearch?.(); return searchConfiguredIndexers(query, context, configuration); }, prepare,
    value => value.results.length > 0 && value.providers.every(provider => provider.status === "ok"));
  return result ?? { results: [], providers: [] };
}

export async function prepareWatchSearch(input: AcquisitionInput) {
  const queries = [input.query, ...(input.isAnime && Number.isInteger(input.absoluteEpisode) ? [`${input.title} ${input.absoluteEpisode}`] : [])];
  await Promise.all(queries.map(query => searchWatchReleases(input, query, true)));
}
