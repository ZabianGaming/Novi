import { MetadataManager } from "./manager.ts";
import { OpenLibraryMetadataProvider } from "./open-library-provider.ts";
import { TvdbMetadataProvider } from "./tvdb-provider.ts";

export function createDefaultMetadataManager(database: D1Database) {
  return new MetadataManager(database).register(new TvdbMetadataProvider()).register(new OpenLibraryMetadataProvider());
}
