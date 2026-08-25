import type { ModuleManifest } from "../types";

export const webShellManifest: ModuleManifest = {
  moduleId: "web-shell",
  name: "Web experience",
  version: "0.4.0",
  description: "Cinematic content rails, a weekly trending chart, category browsing, taste-based recommendations, service settings, title actions, and private player.",
  dependencies: ["core"],
  featureFlags: ["web.browse", "web.trending-chart", "web.category-browse", "web.taste-recommendations", "web.title-details", "web.settings", "web.player", "web.device-recommendations"],
  apiNamespaces: [],
  permissions: ["catalog:browse"],
  commands: [],
  events: { publishes: [], consumes: ["ModuleStateChanged.v1"] },
  state: "enabled",
  health: () => ({ healthy: true }),
};
