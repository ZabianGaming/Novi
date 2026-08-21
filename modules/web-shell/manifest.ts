import type { ModuleManifest } from "../types";

export const webShellManifest: ModuleManifest = {
  moduleId: "web-shell",
  name: "Web experience",
  version: "0.2.0",
  description: "Cinematic content rails, catalog search, title details, and device-personalized recommendations.",
  dependencies: ["core"],
  featureFlags: ["web.browse", "web.title-details", "web.device-recommendations"],
  apiNamespaces: [],
  permissions: ["catalog:browse"],
  commands: [],
  events: { publishes: [], consumes: ["ModuleStateChanged.v1"] },
  state: "enabled",
  health: () => ({ healthy: true }),
};
