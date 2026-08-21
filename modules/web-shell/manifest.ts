import type { ModuleManifest } from "../types";

export const webShellManifest: ModuleManifest = {
  moduleId: "web-shell",
  name: "Web experience",
  version: "0.1.0",
  description: "Responsive navigation, browse rails, and capability-aware UI surfaces.",
  dependencies: ["core"],
  featureFlags: ["web.home", "web.module-status"],
  apiNamespaces: [],
  permissions: ["catalog:browse"],
  commands: [],
  events: { publishes: [], consumes: ["ModuleStateChanged.v1"] },
  state: "enabled",
  health: () => ({ healthy: true }),
};
