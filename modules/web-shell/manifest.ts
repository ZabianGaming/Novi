import type { ModuleManifest } from "../types";

export const webShellManifest: ModuleManifest = {
  moduleId: "web-shell",
  name: "Web experience",
  version: "0.3.0",
  description: "Cinematic content rails, working navigation, service settings, title actions, and private player.",
  dependencies: ["core"],
  featureFlags: ["web.browse", "web.title-details", "web.settings", "web.player", "web.device-recommendations"],
  apiNamespaces: [],
  permissions: ["catalog:browse"],
  commands: [],
  events: { publishes: [], consumes: ["ModuleStateChanged.v1"] },
  state: "enabled",
  health: () => ({ healthy: true }),
};
