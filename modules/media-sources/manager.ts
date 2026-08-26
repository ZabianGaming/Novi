import type { MediaReference, MediaSourceProvider, OpenSourceContext, SourceContext } from "./provider.ts";
import type { MediaSource, OpenedMediaSource } from "./types.ts";

const PROVIDER_ORDER: Record<string, number> = { local: 0, r2: 1, torbox: 2 };

export class MediaSourceManager {
  private readonly providers = new Map<string, MediaSourceProvider>();
  private readonly handles = new Map<string, { handle: OpenedMediaSource; references: Set<string>; provider: MediaSourceProvider }>();

  register(provider: MediaSourceProvider) {
    if (this.providers.has(provider.providerId)) throw new Error(`Duplicate media source provider: ${provider.providerId}`);
    this.providers.set(provider.providerId, provider);
    return this;
  }

  async resolve(reference: MediaReference, context: SourceContext) {
    const results = await Promise.allSettled([...this.providers.values()].filter((provider) => provider.supports(reference)).map((provider) => provider.resolve(reference, context)));
    return results.flatMap((result) => result.status === "fulfilled" ? result.value : []).sort(compareSources);
  }

  async open(source: MediaSource, context: OpenSourceContext, opener: (command: Awaited<ReturnType<MediaSourceProvider["open"]>>) => Promise<OpenedMediaSource>) {
    const existing = [...this.handles.values()].find((entry) => entry.handle.sourceId === source.id && (!entry.handle.expiresAt || Date.parse(entry.handle.expiresAt) > Date.now() + 10_000));
    if (existing) { existing.references.add(context.sessionId); return existing.handle; }
    const provider = this.providers.get(source.provider);
    if (!provider) throw new Error(`No provider registered for ${source.provider}.`);
    const handle = await opener(await provider.open(source, context));
    this.handles.set(handle.handleId, { handle, references: new Set([context.sessionId]), provider });
    return handle;
  }

  async release(handleId: string, sessionId: string) {
    const entry = this.handles.get(handleId); if (!entry) return false;
    entry.references.delete(sessionId);
    if (entry.references.size) return false;
    this.handles.delete(handleId); await entry.provider.close?.(entry.handle); return true;
  }

  references(handleId: string) { return this.handles.get(handleId)?.references.size ?? 0; }
}

function compareSources(left: MediaSource, right: MediaSource) {
  return Number(right.available) - Number(left.available)
    || (PROVIDER_ORDER[left.provider] ?? 99) - (PROVIDER_ORDER[right.provider] ?? 99)
    || Number(left.requiresOpening) - Number(right.requiresOpening)
    || left.displayName.localeCompare(right.displayName);
}
