import type { ModuleManifest } from "../types";
import { getTvdbConfiguration } from "./config";

const configuration = getTvdbConfiguration();

export const tvdbManifest: ModuleManifest = {
  moduleId: "metadata-tvdb",
  name: "TheTVDB metadata",
  version: "0.4.0",
  description: "Authenticated movie and series metadata with genre browsing, typo-tolerant search, request coalescing, fresh caching, and stale provider fallback.",
  dependencies: ["core"],
  featureFlags: ["metadata.tvdb.discover", "metadata.tvdb.search", "metadata.tvdb.fuzzy-search", "metadata.tvdb.genres", "metadata.tvdb.browse", "metadata.tvdb.details", "metadata.tvdb.absolute-episodes", "metadata.tvdb.cache", "metadata.tvdb.stale-fallback"],
  apiNamespaces: ["/api/v1/metadata/tvdb"],
  permissions: ["catalog:browse", "providers:manage"],
  commands: ["DiscoverTvdbCatalog", "SearchTvdbCatalog", "GetTvdbTitle", "ListTvdbGenres", "BrowseTvdbGenre"],
  events: { publishes: ["MetadataSearchCompleted.v1"], consumes: [] },
  state: configuration.configured ? "enabled" : "degraded",
  health: () => configuration.configured
    ? { healthy: true }
    : { healthy: false, reason: "TVDB_API_KEY is not configured" },
};
