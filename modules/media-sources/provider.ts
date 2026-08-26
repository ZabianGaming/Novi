import type { ItemId } from "../domain/ids.ts";
import type { MediaSource, OpenedMediaSource } from "./types.ts";

export interface MediaReference { itemId: ItemId; sourceId?: string; provider?: string; providerKey?: string }
export interface SourceContext { userId: string; signal?: AbortSignal }
export interface OpenSourceContext extends SourceContext { sessionId: string; requestId: string }
export interface OpenSourceCommand { provider: string; providerKey: string; sourceId: string; requestId: string }
export interface ProviderHealth { status: "healthy" | "degraded" | "unavailable"; checkedAt: string; detail?: string }

export interface MediaSourceProvider {
  readonly providerId: string;
  supports(reference: MediaReference): boolean;
  resolve(reference: MediaReference, context: SourceContext): Promise<MediaSource[]>;
  open(source: MediaSource, context: OpenSourceContext): Promise<OpenSourceCommand>;
  renew?(handle: OpenedMediaSource, context: OpenSourceContext): Promise<OpenSourceCommand>;
  close?(handle: OpenedMediaSource): Promise<void>;
  health(): Promise<ProviderHealth>;
}
