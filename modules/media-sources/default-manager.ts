import { MediaSourceManager } from "./manager.ts";
import { TorBoxMediaSourceProvider } from "./torbox-provider.ts";

/** Hosted Novi plays TorBox sources only. */
export function createDefaultMediaSourceManager() {
  return new MediaSourceManager().register(new TorBoxMediaSourceProvider());
}

export function defaultMediaSourceProviders() {
  return [new TorBoxMediaSourceProvider()];
}
