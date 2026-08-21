import type { ModuleManifest } from "../types";
import { getTorBoxConfiguration } from "./config";

const configured = getTorBoxConfiguration().configured;
export const torBoxManifest: ModuleManifest = {
  moduleId: "acquisition-torbox",
  name: "TorBox acquisition",
  version: "0.4.0",
  description: "Indexer-to-TorBox acquisition, shared server-side playback, and durable library import handoff.",
  dependencies: ["core", "search-indexers"],
  featureFlags: ["acquisition.torbox.health", "acquisition.torbox.submit", "acquisition.torbox.watch-now", "acquisition.torbox.library-import", "acquisition.torbox.web-stream", "acquisition.torbox.segment-cache", "acquisition.torbox.shared-stream"],
  apiNamespaces: ["/api/v1/acquisition"],
  permissions: ["acquisition:create", "providers:manage"],
  commands: ["StartWatchAcquisition", "StartLibraryAcquisition", "ImportReadyTorBoxFile", "StreamReadyTorBoxFile"],
  events: { publishes: ["AcquisitionSubmitted.v1"], consumes: ["ContentRequested.v1"] },
  state: configured ? "enabled" : "degraded",
  health: () => configured ? { healthy: true } : { healthy: false, reason: "TORBOX_API_KEY is not configured" },
};
