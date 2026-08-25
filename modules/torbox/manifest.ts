import type { ModuleManifest } from "../types";
import { getTorBoxConfiguration } from "./config";

const configured = getTorBoxConfiguration().configured;
export const torBoxManifest: ModuleManifest = {
  moduleId: "acquisition-torbox",
  name: "TorBox acquisition",
  version: "0.5.0",
  description: "Indexer-to-TorBox acquisition, private playback, and durable library import handoff.",
  dependencies: ["core", "search-indexers", "search-profiles"],
  featureFlags: ["acquisition.torbox.health", "acquisition.torbox.submit", "acquisition.torbox.watch-now", "acquisition.torbox.library-import", "acquisition.torbox.reuse-existing", "acquisition.torbox.web-stream", "acquisition.torbox.stream-guard", "acquisition.browser-direct-play-profile", "acquisition.anime.absolute-numbering", "acquisition.anime.audio-upgrades"],
  apiNamespaces: ["/api/v1/acquisition"],
  permissions: ["acquisition:create", "providers:manage"],
  commands: ["StartWatchAcquisition", "StartLibraryAcquisition", "ImportReadyTorBoxFile", "StreamReadyTorBoxFile"],
  events: { publishes: ["AcquisitionSubmitted.v1"], consumes: ["ContentRequested.v1"] },
  state: configured ? "enabled" : "degraded",
  health: () => configured ? { healthy: true } : { healthy: false, reason: "TORBOX_API_KEY is not configured" },
};
