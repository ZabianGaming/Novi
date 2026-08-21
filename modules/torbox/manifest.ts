import type { ModuleManifest } from "../types";
import { getTorBoxConfiguration } from "./config";

const configured = getTorBoxConfiguration().configured;
export const torBoxManifest: ModuleManifest = {
  moduleId: "acquisition-torbox",
  name: "TorBox acquisition",
  version: "0.1.0",
  description: "Server-side TorBox connection and controlled torrent submission.",
  dependencies: ["core", "search-indexers"],
  featureFlags: ["acquisition.torbox.health", "acquisition.torbox.submit"],
  apiNamespaces: ["/api/v1/acquisition/torbox"],
  permissions: ["acquisition:create", "providers:manage"],
  commands: ["SubmitTorBoxTorrent"],
  events: { publishes: ["AcquisitionSubmitted.v1"], consumes: ["ContentRequested.v1"] },
  state: configured ? "enabled" : "degraded",
  health: () => configured ? { healthy: true } : { healthy: false, reason: "TORBOX_API_KEY is not configured" },
};
