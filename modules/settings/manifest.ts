import type { ModuleManifest } from "../types";
import { serverStoreConfigured } from "../deployment/server-store";

export const systemSettingsManifest: ModuleManifest = {
  moduleId: "system-settings",
  name: "System settings",
  version: "0.1.0",
  description: "Owner-managed encrypted provider, metadata, account, and invitation configuration with environment fallback.",
  dependencies: ["core", "accounts"],
  featureFlags: ["settings.runtime.encrypted", "settings.runtime.masked-secrets", "settings.runtime.environment-fallback", "settings.runtime.admin-ui"],
  apiNamespaces: ["/api/v1/settings"],
  permissions: ["settings:read", "settings:manage"],
  commands: ["SaveRuntimeConfiguration", "ClearRuntimeConfiguration"],
  events: { publishes: ["RuntimeConfigurationChanged.v1"], consumes: [] },
  state: serverStoreConfigured() && process.env.NOVI_CONFIG_ENCRYPTION_KEY ? "enabled" : "degraded",
  health: () => serverStoreConfigured() && process.env.NOVI_CONFIG_ENCRYPTION_KEY ? { healthy: true } : { healthy: false, reason: "Persistent storage and NOVI_CONFIG_ENCRYPTION_KEY are required to save application setup." },
};
