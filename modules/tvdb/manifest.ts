import type { ModuleManifest } from "../types";
import { getTvdbConfiguration } from "./config";

const configuration = getTvdbConfiguration();

export const tvdbManifest: ModuleManifest = {
  moduleId: "metadata-tvdb",
  name: "TheTVDB metadata",
  version: "0.1.0",
  description: "Authenticated series search and normalized TVDB identity records.",
  dependencies: ["core"],
  featureFlags: ["metadata.tvdb.search"],
  apiNamespaces: ["/api/v1/metadata/tvdb"],
  permissions: ["catalog:browse", "providers:manage"],
  commands: ["SearchTvdbSeries"],
  events: { publishes: ["MetadataSearchCompleted.v1"], consumes: [] },
  state: configuration.configured ? "enabled" : "degraded",
  health: () => configuration.configured
    ? { healthy: true }
    : { healthy: false, reason: "TVDB_API_KEY is not configured" },
};
