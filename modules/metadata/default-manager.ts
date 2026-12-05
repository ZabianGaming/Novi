import { MetadataManager } from "./manager.ts";
import { OpenLibraryMetadataProvider } from "./open-library-provider.ts";
import { TvdbMetadataProvider } from "./tvdb-provider.ts";

export function createDefaultMetadataManager() {
  return new MetadataManager().register(new TvdbMetadataProvider()).register(new OpenLibraryMetadataProvider());
}
