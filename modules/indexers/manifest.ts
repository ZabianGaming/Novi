import type { ModuleManifest } from "../types";
import { getIndexerConfigurations } from "./config";

const configured = getIndexerConfigurations().filter((indexer) => indexer.enabled).length;

export const indexerManifest: ModuleManifest = {
  moduleId: "search-indexers",
  name: "Indexer search",
  version: "0.1.0",
  description: "Torznab/Newznab provider registry, normalized search, health, and network policy.",
  dependencies: ["core"],
  featureFlags: ["indexers.definitions", "indexers.search"],
  apiNamespaces: ["/api/v1/indexers"],
  permissions: ["indexers:search", "indexers:manage"],
  commands: ["SearchIndexers"],
  events: { publishes: ["IndexerSearchCompleted.v1"], consumes: [] },
  state: configured ? "enabled" : "degraded",
  health: () => configured
    ? { healthy: true }
    : { healthy: false, reason: "No enabled indexers are configured" },
};
