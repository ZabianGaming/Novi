import type { ModuleManifest } from "../types";
import { getLocalLibraryConfiguration } from "./config";

export const localLibraryManifest: ModuleManifest = {
  moduleId: "library-local", name: "Local media library", version: "0.1.0",
  description: "Loopback-isolated staging, FFprobe verification, atomic promotion, and local range playback.", dependencies: ["core"],
  featureFlags: ["library.local-storage", "library.staging", "library.ffprobe", "library.atomic-promotion", "library.range-streaming"], apiNamespaces: ["/api/v1/library"],
  permissions: ["library:read", "library:manage", "storage:write"], commands: ["ImportMedia", "ProbeMedia", "PromoteMedia", "StreamLocalAsset"],
  events: { publishes: ["ImportVerified.v1", "MediaPromoted.v1"], consumes: ["ArtifactReady.v1"] }, state: getLocalLibraryConfiguration().configured ? "enabled" : "degraded",
  health: () => getLocalLibraryConfiguration().configured ? { healthy: true } : { healthy: false, reason: "The local media worker is not configured in this process." },
};
