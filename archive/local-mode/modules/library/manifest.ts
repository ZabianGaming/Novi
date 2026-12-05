import type { ModuleManifest } from "../types";
import { getLocalLibraryConfiguration } from "./config";

export const localLibraryManifest: ModuleManifest = {
  moduleId: "library-local", name: "Local media library", version: "0.4.0",
  description: "Canonical items and provider-neutral sources with incremental refresh, reconciliation, probing, trickplay, atomic promotion, and range playback.", dependencies: ["core"],
  featureFlags: ["library.canonical-items", "library.media-source-manager", "library.local-storage", "library.discovery", "library.incremental-refresh", "library.full-reconciliation", "library.persistent-roots", "library.staging", "library.ffprobe", "library.atomic-promotion", "library.range-streaming", "library.trickplay"], apiNamespaces: ["/api/v1/library"],
  permissions: ["library:read", "library:manage", "storage:write"], commands: ["DiscoverLocalMedia", "RefreshLibrary", "ReconcileLibrary", "ImportMedia", "ProbeMedia", "PromoteMedia", "StreamLocalAsset", "GenerateTrickplay"],
  events: { publishes: ["ImportVerified.v1", "MediaPromoted.v1", "LibraryItemAdded.v1", "LibraryItemUpdated.v1", "LibraryItemRemoved.v1", "LibraryPathChanged.v1", "MediaProbeCompleted.v1", "MediaSourceChanged.v1"], consumes: ["ArtifactReady.v1", "TaskProgressed.v1"] }, state: getLocalLibraryConfiguration().configured ? "enabled" : "degraded",
  health: () => getLocalLibraryConfiguration().configured ? { healthy: true } : { healthy: false, reason: "The local media worker is not configured in this process." },
};
