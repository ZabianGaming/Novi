import { TvdbClient } from "../tvdb/client.ts";
import type { LibraryItem } from "../media-items/types.ts";
import type { MetadataProvider, ProviderContext } from "./provider.ts";

export class TvdbMetadataProvider implements MetadataProvider<string> {
  readonly providerId = "tvdb"; readonly order = 20;
  private readonly client: TvdbClient; constructor(client = new TvdbClient()) { this.client = client; }
  supports(kind: LibraryItem["kind"]) { return ["movie", "series", "season", "episode"].includes(kind); }
  async identify(lookup: string, context: ProviderContext) { void context; return (await this.client.searchCatalog(lookup, 10)).map((value, index) => ({ confidence: Math.max(.5, 1 - index * .05), externalId: String(value.tvdbId), value: { title: value.name, year: value.year, imageUrl: value.imageUrl } })); }
  async refresh(item: LibraryItem, context: ProviderContext) { const rawId = context.externalIds.tvdb; const id = Number(rawId); if (!Number.isSafeInteger(id) || id < 1) throw new Error("TVDB external ID is required for refresh."); const kind = item.kind === "movie" ? "movie" : "series"; const title = await this.client.getTitle(kind, id); return { values: { title: title.name, overview: title.overview, year: title.year, imageUrl: title.imageUrl, genres: title.genres, runtimeMinutes: title.runtime, status: title.status }, providerRevision: null, fetchedAt: new Date().toISOString() }; }
  async health() { try { await this.client.searchCatalog("test", 1); return { status: "healthy" as const, checkedAt: new Date().toISOString() }; } catch (error) { return { status: "degraded" as const, checkedAt: new Date().toISOString(), detail: error instanceof Error ? error.message : "TVDB is unavailable." }; } }
}
