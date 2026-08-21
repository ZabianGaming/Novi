export type ModuleState = "enabled" | "disabled" | "degraded";

export interface ModuleManifest {
  moduleId: string;
  name: string;
  version: `${number}.${number}.${number}`;
  description: string;
  dependencies: readonly string[];
  featureFlags: readonly string[];
  apiNamespaces: readonly string[];
  permissions: readonly string[];
  commands: readonly string[];
  events: {
    publishes: readonly string[];
    consumes: readonly string[];
  };
  state: ModuleState;
  health: () => { healthy: boolean; reason?: string };
}

export interface PublicCapabilityDocument {
  apiVersion: "v1";
  generatedAt: string;
  modules: Array<{
    moduleId: string;
    version: string;
    state: ModuleState;
    featureFlags: readonly string[];
    apiNamespaces: readonly string[];
  }>;
}
