import { MediaSourceManager } from "./manager.ts";
import { TorBoxMediaSourceProvider } from "./torbox-provider.ts";

/** Hosted Novi plays TorBox sources only. */
export function createDefaultMediaSourceManager(database: D1Database | undefined) {
  return new MediaSourceManager().register(new TorBoxMediaSourceProvider(database));
}

export function defaultMediaSourceProviders(database: D1Database | undefined) {
  return [new TorBoxMediaSourceProvider(database)];
}
