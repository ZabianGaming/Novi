import type { ModuleManifest } from "../types";

export const coreManifest: ModuleManifest = {
  moduleId: "core",
  name: "Core domain",
  version: "0.1.0",
  description: "Shared identity, policy, health, and module lifecycle contracts.",
  dependencies: [],
  featureFlags: ["core.health", "core.capabilities"],
  apiNamespaces: ["/api/v1/capabilities", "/api/v1/admin/health"],
  permissions: ["core:read", "modules:manage"],
  commands: ["EnableModule", "DisableModule"],
  events: { publishes: ["ModuleStateChanged.v1"], consumes: [] },
  state: "enabled",
  health: () => ({ healthy: true }),
};
