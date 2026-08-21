import type { ModuleManifest } from "../types";

export const accountManifest: ModuleManifest = {
  moduleId: "accounts",
  name: "User accounts",
  version: "0.1.0",
  description: "User identity and profile-scoped data contracts, beginning with local profiles and migration-ready storage boundaries.",
  dependencies: ["core"],
  featureFlags: ["accounts.local-profile", "accounts.scoped-history", "accounts.active-profile"],
  apiNamespaces: [],
  permissions: ["profile:read", "profile:manage-own"],
  commands: ["CreateProfile", "SelectProfile"],
  events: { publishes: ["ActiveProfileChanged.v1"], consumes: [] },
  state: "enabled",
  health: () => ({ healthy: true }),
};
