import type { ModuleManifest } from "../types";
import { getRuntimeBindings } from "../runtime";

export const searchProfilesManifest: ModuleManifest = {
  moduleId: "search-profiles",
  name: "Search profiles",
  version: "0.1.0",
  description: "Soft release scoring with quality and file-size preferences assigned per user.",
  dependencies: ["core", "accounts", "search-indexers"],
  featureFlags: ["profiles.search.soft-scoring", "profiles.search.sliders", "profiles.search.user-defaults", "profiles.search.anime-audio-upgrades"],
  apiNamespaces: ["/api/v1/profiles"],
  permissions: ["profiles:read", "profiles:manage"],
  commands: ["UpdateSearchProfile", "AssignUserSearchProfile", "RankReleaseCandidates"],
  events: { publishes: ["SearchProfileUpdated.v1", "UserSearchProfileAssigned.v1"], consumes: ["IndexerSearchCompleted.v1"] },
  state: getRuntimeBindings().DB ? "enabled" : "degraded",
  health: () => getRuntimeBindings().DB ? { healthy: true } : { healthy: false, reason: "Built-in profiles are available, but persistent assignment storage is unavailable." },
};
