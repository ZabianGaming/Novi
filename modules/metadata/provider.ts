import type { LibraryItem, LibraryItemKind } from "../media-items/types.ts";
import type { ProviderHealth } from "../media-sources/provider.ts";

export interface ProviderContext { language: string; signal?: AbortSignal; externalIds: Record<string, string>; mode: "missing-only" | "stale-only" | "replace-all" }
export interface ProviderMatch<T> { confidence: number; externalId: string; value: T }
export interface ProviderMetadata<T = Record<string, unknown>> { values: T; providerRevision: string | null; fetchedAt: string }
export interface MetadataProvider<TLookup = unknown, TResult extends Record<string, unknown> = Record<string, unknown>> {
  readonly providerId: string; readonly order: number; supports(kind: LibraryItemKind): boolean;
  identify(lookup: TLookup, context: ProviderContext): Promise<Array<ProviderMatch<TResult>>>;
  refresh(item: LibraryItem, context: ProviderContext): Promise<ProviderMetadata<TResult>>;
  health(): Promise<ProviderHealth>;
}
