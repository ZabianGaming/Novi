import { coreManifest } from "./core/manifest";
import { indexerManifest } from "./indexers/manifest";
import type { ModuleManifest, PublicCapabilityDocument } from "./types";
import { tvdbManifest } from "./tvdb/manifest";
import { torBoxManifest } from "./torbox/manifest";
import { subtitleManifest } from "./subtitles/manifest";
import { webShellManifest } from "./web-shell/manifest";
import { accountManifest } from "./accounts/manifest";
import { localLibraryManifest } from "./library/manifest";
import { playbackManifest } from "./playback/manifest";
import { searchProfilesManifest } from "./profiles/manifest";
import { audiobookManifest } from "./audiobooks/manifest";
import { systemSettingsManifest } from "./settings/manifest";

const manifests = [coreManifest, accountManifest, systemSettingsManifest, webShellManifest, tvdbManifest, localLibraryManifest, playbackManifest, indexerManifest, searchProfilesManifest, torBoxManifest, subtitleManifest, audiobookManifest] as const;

class ModuleRegistry {
  private readonly modules = new Map<string, ModuleManifest>();

  constructor(initialModules: readonly ModuleManifest[]) {
    for (const manifest of initialModules) this.install(manifest);
    this.validateDependencies();
  }

  install(manifest: ModuleManifest) {
    if (this.modules.has(manifest.moduleId)) {
      throw new Error(`Module already installed: ${manifest.moduleId}`);
    }
    this.modules.set(manifest.moduleId, Object.freeze(manifest));
  }

  capabilities(): PublicCapabilityDocument {
    return {
      apiVersion: "v1",
      generatedAt: new Date().toISOString(),
      modules: [...this.modules.values()]
        .filter((module) => module.state !== "disabled")
        .map(({ moduleId, version, state, featureFlags, apiNamespaces }) => ({
          moduleId,
          version,
          state,
          featureFlags,
          apiNamespaces,
        })),
    };
  }

  health() {
    return [...this.modules.values()].map((module) => ({
      moduleId: module.moduleId,
      name: module.name,
      version: module.version,
      description: module.description,
      state: module.state,
      ...module.health(),
    }));
  }

  private validateDependencies() {
    for (const registeredModule of this.modules.values()) {
      for (const dependency of registeredModule.dependencies) {
        if (!this.modules.has(dependency)) {
          throw new Error(`${registeredModule.moduleId} requires missing module: ${dependency}`);
        }
      }
    }
  }
}

export const moduleRegistry = new ModuleRegistry(manifests);
