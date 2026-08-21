import type { IndexerDefinition } from "./types";

export const builtInIndexerDefinitions: readonly IndexerDefinition[] = [
  {
    definitionId: "generic-torznab",
    name: "Generic Torznab",
    protocol: "torznab",
    description: "Connect any authorized Torznab-compatible torrent indexer or proxy.",
    defaultCategories: [2000, 5000, 7000],
    capabilities: ["caps", "search", "tv-search", "movie-search", "book-search"],
  },
  {
    definitionId: "generic-newznab",
    name: "Generic Newznab",
    protocol: "newznab",
    description: "Connect any authorized Newznab-compatible Usenet indexer.",
    defaultCategories: [2000, 5000, 7000],
    capabilities: ["caps", "search", "tv-search", "movie-search", "book-search"],
  },
] as const;
