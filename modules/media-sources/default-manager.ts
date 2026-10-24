import { deploymentMode } from "../deployment/profile.ts";
import { LocalMediaSourceProvider } from "./local-provider.ts";
import { MediaSourceManager } from "./manager.ts";
import { R2MediaSourceProvider } from "./r2-provider.ts";
import { TorBoxMediaSourceProvider } from "./torbox-provider.ts";

export function createDefaultMediaSourceManager(database: D1Database | undefined) {
  if (deploymentMode() === "cloud") return new MediaSourceManager().register(new TorBoxMediaSourceProvider(database));
  return new MediaSourceManager()
    .register(new LocalMediaSourceProvider(database))
    .register(new R2MediaSourceProvider(database))
    .register(new TorBoxMediaSourceProvider(database));
}

export function defaultMediaSourceProviders(database: D1Database | undefined) {
  if (deploymentMode() === "cloud") return [new TorBoxMediaSourceProvider(database)];
  return [new LocalMediaSourceProvider(database), new R2MediaSourceProvider(database), new TorBoxMediaSourceProvider(database)] as const;
}
