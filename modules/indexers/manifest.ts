import type { ModuleManifest } from "../types";

export const indexerManifest: ModuleManifest = {
  moduleId: "search-indexers",
  name: "Indexer search",
  version: "0.3.0",
  description: "Native public adapters plus persistent Torznab/Newznab configuration, normalized search, health, and secure source resolution.",
  dependencies: ["core"],
  featureFlags: ["indexers.definitions", "indexers.configuration", "indexers.search", "indexers.acquire"],
  apiNamespaces: ["/api/v1/indexers"],
  permissions: ["indexers:search", "indexers:manage"],
  commands: ["ConfigureIndexer", "EnableIndexer", "DisableIndexer", "SearchIndexers"],
  events: { publishes: ["IndexerSearchCompleted.v1"], consumes: [] },
  state: "enabled",
  health: () => ({ healthy: true }),
};
