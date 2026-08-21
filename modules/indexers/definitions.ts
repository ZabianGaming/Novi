import type { IndexerDefinition } from "./types";

export const builtInIndexerDefinitions: readonly IndexerDefinition[] = [
  {
    definitionId: "1337x",
    name: "1337x",
    protocol: "cardigann",
    supportLevel: "catalog-only",
    defaultEnabled: true,
    description: "Torrent indexer definition selected for interactive search.",
    configurationHint: "Requires an authorized Cardigann-compatible bridge before search is active.",
    defaultCategories: [2000, 5000, 7000],
    capabilities: ["search", "tv-search", "movie-search"],
  },
  {
    definitionId: "animetosho",
    name: "AnimeTosho",
    protocol: "cardigann",
    supportLevel: "catalog-only",
    defaultEnabled: true,
    description: "Anime-focused torrent indexer definition selected for search.",
    configurationHint: "Requires an authorized Cardigann-compatible bridge before search is active.",
    defaultCategories: [5070],
    capabilities: ["search", "tv-search", "rss"],
  },
  {
    definitionId: "isohunt2",
    name: "Isohunt2",
    protocol: "cardigann",
    supportLevel: "catalog-only",
    defaultEnabled: true,
    description: "General torrent indexer definition selected for interactive search.",
    configurationHint: "Requires an authorized Cardigann-compatible bridge before search is active.",
    defaultCategories: [2000, 5000, 7000],
    capabilities: ["search", "tv-search", "movie-search"],
  },
  {
    definitionId: "limetorrents",
    name: "LimeTorrents",
    protocol: "cardigann",
    supportLevel: "catalog-only",
    defaultEnabled: true,
    description: "General torrent indexer definition selected for interactive search.",
    configurationHint: "Requires an authorized Cardigann-compatible bridge before search is active.",
    defaultCategories: [2000, 5000, 7000],
    capabilities: ["search", "tv-search", "movie-search"],
  },
  {
    definitionId: "thepiratebay",
    name: "ThePirateBay",
    protocol: "cardigann",
    supportLevel: "catalog-only",
    defaultEnabled: true,
    description: "General torrent indexer definition selected for interactive search.",
    configurationHint: "Requires an authorized Cardigann-compatible bridge before search is active.",
    defaultCategories: [2000, 5000, 7000],
    capabilities: ["search", "tv-search", "movie-search"],
  },
  {
    definitionId: "torrentdownloads",
    name: "TorrentDownloads",
    protocol: "cardigann",
    supportLevel: "catalog-only",
    defaultEnabled: true,
    description: "General torrent indexer definition selected for interactive search.",
    configurationHint: "Requires an authorized Cardigann-compatible bridge before search is active.",
    defaultCategories: [2000, 5000, 7000],
    capabilities: ["search", "tv-search", "movie-search"],
  },
  {
    definitionId: "torrentio",
    name: "Torrentio",
    protocol: "cardigann",
    supportLevel: "catalog-only",
    defaultEnabled: true,
    description: "Torrentio provider definition selected for interactive search.",
    configurationHint: "Requires an authorized compatible bridge before search is active.",
    defaultCategories: [2000, 5000],
    capabilities: ["search", "tv-search", "movie-search"],
  },
  {
    definitionId: "generic-torznab",
    name: "Generic Torznab",
    protocol: "torznab",
    supportLevel: "native",
    description: "Any authorized Torznab-compatible torrent indexer.",
    configurationHint: "Use the provider's Torznab API endpoint and API key.",
    defaultCategories: [2000, 5000, 7000],
    capabilities: ["caps", "search", "tv-search", "movie-search", "book-search"],
  },
  {
    definitionId: "generic-newznab",
    name: "Generic Newznab",
    protocol: "newznab",
    supportLevel: "native",
    description: "Any authorized Newznab-compatible Usenet indexer.",
    configurationHint: "Use the provider's Newznab API endpoint and API key.",
    defaultCategories: [2000, 5000, 7000],
    capabilities: ["caps", "search", "tv-search", "movie-search", "book-search"],
  },
  {
    definitionId: "prowlarr-torznab-proxy",
    name: "Prowlarr compatibility",
    protocol: "torznab",
    supportLevel: "compatible",
    description: "Use an existing Prowlarr indexer endpoint during gradual migration.",
    configurationHint: "Copy one indexer's Torznab feed URL and Prowlarr API key.",
    defaultCategories: [2000, 5000, 7000],
    capabilities: ["caps", "search", "migration"],
  },
  {
    definitionId: "jackett-torznab-proxy",
    name: "Jackett compatibility",
    protocol: "torznab",
    supportLevel: "compatible",
    description: "Search a Jackett Torznab endpoint without changing Novi's result contract.",
    configurationHint: "Copy an indexer's Torznab feed URL and Jackett API key.",
    defaultCategories: [2000, 5000, 7000],
    capabilities: ["caps", "search", "migration"],
  },
  {
    definitionId: "nzbhydra-newznab-proxy",
    name: "NZBHydra2 compatibility",
    protocol: "newznab",
    supportLevel: "compatible",
    description: "Search an authorized NZBHydra2 Newznab endpoint through Novi.",
    configurationHint: "Use the NZBHydra2 Newznab API URL and API key.",
    defaultCategories: [2000, 5000, 7000],
    capabilities: ["caps", "search", "migration"],
  },
  {
    definitionId: "cardigann-local-catalog",
    name: "Cardigann definition",
    protocol: "cardigann",
    supportLevel: "catalog-only",
    description: "Register local Cardigann metadata for a future isolated connector runtime.",
    configurationHint: "Catalog metadata is supported; scraper execution is not enabled yet.",
    defaultCategories: [],
    capabilities: ["metadata-import", "settings-schema"],
  },
] as const;

export function getIndexerDefinitions(): IndexerDefinition[] {
  return [...builtInIndexerDefinitions, ...getCustomDefinitions()];
}

function getCustomDefinitions(): IndexerDefinition[] {
  const raw = process.env.NOVI_INDEXER_DEFINITIONS_JSON?.trim();
  if (!raw) return [];

  let values: unknown;
  try { values = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(values)) return [];

  const reserved = new Set(builtInIndexerDefinitions.map((definition) => definition.definitionId));
  return values.flatMap((value): IndexerDefinition[] => {
    if (!value || typeof value !== "object") return [];
    const input = value as Record<string, unknown>;
    const definitionId = typeof input.definitionId === "string" ? input.definitionId.trim() : "";
    const name = typeof input.name === "string" ? input.name.trim() : "";
    const protocol = input.protocol;
    if (!/^[a-z][a-z0-9-]{1,63}$/.test(definitionId) || reserved.has(definitionId) || !name) return [];
    if (protocol !== "torznab" && protocol !== "newznab" && protocol !== "cardigann") return [];
    reserved.add(definitionId);

    return [{
      definitionId,
      name,
      protocol,
      supportLevel: protocol === "cardigann" ? "catalog-only" : "compatible",
      defaultEnabled: input.defaultEnabled === true,
      description: typeof input.description === "string" ? input.description.slice(0, 240) : "Custom administrator-provided definition.",
      configurationHint: typeof input.configurationHint === "string" ? input.configurationHint.slice(0, 240) : "Supply an authorized endpoint and credentials separately.",
      defaultCategories: Array.isArray(input.defaultCategories)
        ? input.defaultCategories.filter((category): category is number => Number.isSafeInteger(category) && category > 0)
        : [],
      capabilities: Array.isArray(input.capabilities)
        ? input.capabilities.filter((capability): capability is string => typeof capability === "string").slice(0, 12)
        : ["search"],
    }];
  });
}
