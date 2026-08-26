import { ensureNoviSchema } from "../persistence.ts";
import { D1MediaSourceRepository } from "./repository.ts";
import type { MediaSourceProvider, MediaReference, OpenSourceCommand, OpenSourceContext, ProviderHealth, SourceContext } from "./provider.ts";
import type { MediaSource, MediaSourceProviderId, OpenedMediaSource } from "./types.ts";

export abstract class DatabaseMediaSourceProvider implements MediaSourceProvider {
  readonly providerId: MediaSourceProviderId;
  protected readonly database: D1Database;
  private readonly sources: D1MediaSourceRepository;

  constructor(providerId: MediaSourceProviderId, database: D1Database) { this.providerId = providerId; this.database = database; this.sources = new D1MediaSourceRepository(database); }
  supports(reference: MediaReference) { return !reference.provider || reference.provider === this.providerId; }
  async resolve(reference: MediaReference, context: SourceContext) { void context; return (await this.sources.listForItem(reference.itemId, true)).filter((source) => source.provider === this.providerId && (!reference.sourceId || source.id === reference.sourceId)); }
  async open(source: MediaSource, context: OpenSourceContext): Promise<OpenSourceCommand> {
    if (source.provider !== this.providerId) throw new TypeError(`Source does not belong to ${this.providerId}.`);
    await ensureNoviSchema(this.database);
    const row = await this.database.prepare("SELECT provider_key AS providerKey FROM media_sources WHERE id = ? AND provider = ? AND available = 1").bind(source.id, this.providerId).first<{ providerKey: string }>();
    if (!row) throw new Error("Media source is unavailable.");
    return { provider: this.providerId, providerKey: row.providerKey, sourceId: source.id, requestId: context.requestId };
  }
  async renew(handle: OpenedMediaSource, context: OpenSourceContext) {
    const source = await this.sources.get(handle.sourceId);
    if (!source) throw new Error("Media source no longer exists.");
    return this.open(source, context);
  }
  async close(handle: OpenedMediaSource) { void handle; }
  abstract health(): Promise<ProviderHealth>;
}
