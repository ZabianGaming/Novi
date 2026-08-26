import { OpenLibraryClient } from "../audiobooks/metadata.ts";
import type { LibraryItem } from "../media-items/types.ts";
import type { MetadataProvider, ProviderContext } from "./provider.ts";

export class OpenLibraryMetadataProvider implements MetadataProvider<string> {
  readonly providerId = "open-library"; readonly order = 20;
  private readonly client: OpenLibraryClient; constructor(client = new OpenLibraryClient()) { this.client = client; }
  supports(kind: LibraryItem["kind"]) { return kind === "audiobook" || kind === "chapter"; }
  async identify(lookup: string, context: ProviderContext) { void context; return (await this.client.search(lookup, 10)).map((value, index) => ({ confidence: Math.max(.5, 1 - index * .05), externalId: value.id, value: { title: value.title, authors: value.authors, coverUrl: value.coverUrl, year: value.firstPublished } })); }
  async refresh(_item: LibraryItem, context: ProviderContext) { const id = context.externalIds["open-library"]; if (!id) throw new Error("Open Library external ID is required for refresh."); const book = await this.client.book(id); return { values: { title: book.title, authors: book.authors, coverUrl: book.coverUrl, year: book.firstPublished, description: book.description, subjects: book.subjects }, providerRevision: null, fetchedAt: new Date().toISOString() }; }
  async health() { try { await this.client.search("test", 1); return { status: "healthy" as const, checkedAt: new Date().toISOString() }; } catch (error) { return { status: "degraded" as const, checkedAt: new Date().toISOString(), detail: error instanceof Error ? error.message : "Open Library is unavailable." }; } }
}
