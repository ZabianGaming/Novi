import { PreparationCache } from "./preparation-cache.ts";
import { searchConfiguredIndexers, type FederatedSearchResponse } from "../indexers/search";
import { resolveIndexerConfigurations, resolveNativeIndexers } from "../indexers/store";
import type { AcquisitionInput } from "./service";
import { deploymentMode } from "../deployment/profile.ts";

const prepared = new PreparationCache<FederatedSearchResponse>();
const configurations = new WeakMap<AcquisitionInput, ReturnType<typeof loadIndexers>>();
const packIndexers = ["1337x", "thepiratebay", "limetorrents", "torrentdownloads", "isohunt2", "animetosho"];
const loadIndexers = () => Promise.all([resolveIndexerConfigurations(), resolveNativeIndexers()]);

/** Cache raw discovery only; playback always reranks and checks TorBox/device state. */
export async function searchWatchReleases(input: AcquisitionInput, query: string, prepare = false, onSearch?: () => void,
  pack?: "season" | "series", reuseConfiguration = false) {
  const context = { imdbId: pack ? null : input.imdbId, mediaType: input.mediaType,
    season: pack === "series" ? null : input.season, episode: pack ? null : input.episode };
  let loaded = reuseConfiguration ? configurations.get(input) : undefined;
  if (!loaded) { loaded = loadIndexers(); if (reuseConfiguration) configurations.set(input, loaded); }
  let configuration = await loaded;
  if (pack) {
    const configured = configuration[0].filter(indexer => indexer.enabled && indexer.protocol === "torznab").sort((a, b) => a.priority - b.priority);
    const native = packIndexers.flatMap(id => configuration[1].filter(indexer => indexer.enabled && indexer.id === id && (id !== "animetosho" || input.isAnime)));
    // Each round gets its own cache claim, provider requests and cache finish.
    // Keep fallback inside the same Workers Free request as exact discovery.
    const limit = deploymentMode() === "cloud" ? 2 : Infinity;
    configuration = [configured.slice(0, limit), native.slice(0, Math.max(0, limit - configured.length))];
    if (!configuration[0].length && !configuration[1].length) return { results: [], providers: [] };
  }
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
