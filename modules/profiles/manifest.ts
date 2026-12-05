import type { ModuleManifest } from "../types";
import { serverStoreConfigured } from "../deployment/server-store";

export const searchProfilesManifest: ModuleManifest = {
  moduleId: "search-profiles",
  name: "Playback quality",
  version: "0.1.0",
  description: "Shared quality and size ranking weights selected through account streaming preferences.",
  dependencies: ["core", "accounts", "search-indexers"],
  featureFlags: ["profiles.search.soft-scoring", "profiles.search.sliders", "profiles.search.user-defaults", "profiles.playback.shared-weights"],
  apiNamespaces: ["/api/v1/profiles"],
  permissions: ["profiles:read", "profiles:manage"],
  commands: ["UpdateSearchProfile", "UpdateStreamingProfile", "RankReleaseCandidates"],
  events: { publishes: ["SearchProfileUpdated.v1", "UserSearchProfileAssigned.v1"], consumes: ["IndexerSearchCompleted.v1"] },
  state: serverStoreConfigured() ? "enabled" : "degraded",
  health: () => serverStoreConfigured() ? { healthy: true } : { healthy: false, reason: "Built-in profiles are available, but persistent quality definition storage is unavailable." },
};
