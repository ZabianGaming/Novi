import type { ModuleManifest } from "../types";
import { getArrConfigurations } from "./config";

const configurations = getArrConfigurations();
const configured = Object.values(configurations).filter((configuration) => configuration.configured).length;

export const arrManifest: ModuleManifest = {
  moduleId: "requests-arr",
  name: "Sonarr / Radarr requests",
  version: "0.1.0",
  description: "TV and movie requests through administrator-managed Sonarr and Radarr instances.",
  dependencies: ["core"],
  featureFlags: ["requests.sonarr", "requests.radarr"],
  apiNamespaces: ["/api/v1/requests"],
  permissions: ["requests:create", "providers:manage"],
  commands: ["RequestSeries", "RequestMovie"],
  events: { publishes: ["ContentRequested.v1"], consumes: [] },
  state: configured ? "enabled" : "degraded",
  health: () => configured ? { healthy: true } : { healthy: false, reason: "Sonarr and Radarr are not configured" },
};
