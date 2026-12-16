import { connection, result } from "./collections.ts";

export interface ImportBatch {
  id: string;
  provider_scope: string;
  video_ids: string[];
  collection_ids: string[];
  save_to_airlock: boolean;
  attempt: number;
  created_at: string;
  dismissed_at: string | null;
}

export interface ImportItem {
  video_id: string;
  web_id: number | null;
  file_id: number | null;
  state: "queued" | "downloading" | "finishing" | "complete" | "failed";
  error: string | null;
  airlock: "none" | "pending" | "saved" | "failed";
  collections: Record<string, "added" | "missing" | "failed">;
}

export interface ImportInput { id: string; videoIds: string[]; collectionIds: string[]; saveToAirLock: boolean; newCollectionName?: string }
const BATCHES = "novi_content_import_batches";
const ITEMS = "novi_content_import_items";
const SOURCES = "novi_content_import_sources";
const batchColumns = "id,video_ids,collection_ids,save_to_airlock,attempt,created_at";
const internalBatchColumns = `${batchColumns},provider_scope,dismissed_at`;
const itemColumns = "video_id,web_id,file_id,state,error,airlock,collections";

export function importStore() {
  const { client, serverId } = connection();
  return {
    async start(input: ImportInput, userId: string, providerScope: string) {
      return await result(() => client.rpc(input.newCollectionName ? "novi_start_content_import_with_collection" : "novi_start_content_import", {
        p_server_id: serverId, p_id: input.id, p_requested_by: userId, p_provider_scope: providerScope,
        p_video_ids: input.videoIds, p_collection_ids: input.collectionIds, p_save_to_airlock: input.saveToAirLock,
        ...(input.newCollectionName ? { p_name: input.newCollectionName } : {}),
      })) as "existing" | "created" | "conflict" | "collection_not_found" | "collection_limit" | "invalid_collection";
    },
    async batch(id: string) {
      return await result(() => client.from(BATCHES).select(internalBatchColumns).eq("server_id", serverId).eq("id", id).maybeSingle()) as ImportBatch | null;
    },
    async recent() {
      const batches = await result(() => client.from(BATCHES).select(`${batchColumns},${ITEMS}(${itemColumns})`)
        .eq("server_id", serverId).is("dismissed_at", null).order("created_at", { ascending: false }).limit(20)) as (Omit<ImportBatch, "provider_scope" | "dismissed_at"> & { novi_content_import_items: ImportItem[] })[];
      return batches.map(({ novi_content_import_items: items, ...batch }) => ({ ...batch, items }));
    },
    async items(batchId: string) {
      return await result(() => client.from(ITEMS).select(itemColumns).eq("server_id", serverId).eq("batch_id", batchId)) as ImportItem[];
    },
    async item(batchId: string, videoId: string) {
      return await result(() => client.from(ITEMS).select(itemColumns).eq("server_id", serverId).eq("batch_id", batchId).eq("video_id", videoId).single()) as ImportItem;
    },
    async nextAttempt(batch: ImportBatch) {
      return await result(() => client.rpc("novi_retry_content_import", { p_server_id: serverId, p_id: batch.id, p_attempt: batch.attempt })
        .select(internalBatchColumns).maybeSingle()) as ImportBatch | null;
    },
    async dismiss(target: Pick<ImportBatch, "id" | "attempt"> | null, stopped: Pick<ImportBatch, "id" | "attempt">[]) {
      return await result(() => client.rpc("novi_dismiss_content_imports", {
        p_server_id: serverId, p_id: target?.id ?? null, p_attempt: target?.attempt ?? null, p_stopped: stopped,
      })) as number;
    },
    async update(batchId: string, videoId: string, patch: Partial<Omit<ImportItem, "video_id">>) {
      await result(() => client.from(ITEMS).update(patch).eq("server_id", serverId).eq("batch_id", batchId).eq("video_id", videoId).select("video_id").single());
    },
    async reserve(scope: string, videoId: string, reservation: string) {
      // Only the request that inserted the row may send a create request.
      const created = await result(() => client.from(SOURCES).upsert({ server_id: serverId, provider_scope: scope, video_id: videoId, reservation },
        { onConflict: "server_id,provider_scope,video_id", ignoreDuplicates: true }).select("reservation").maybeSingle());
      return Boolean(created);
    },
    async source(scope: string, videoId: string) {
      return await result(() => client.from(SOURCES).select("web_id,reservation,reserved_at").eq("server_id", serverId).eq("provider_scope", scope).eq("video_id", videoId).maybeSingle()) as
        { web_id: number | null; reservation: string; reserved_at: string } | null;
    },
    async reclaimSource(scope: string, videoId: string, previous: string, reservation: string) {
      const changed = await result(() => client.from(SOURCES).update({ reservation, reserved_at: new Date().toISOString() })
        .eq("server_id", serverId).eq("provider_scope", scope).eq("video_id", videoId).eq("reservation", previous)
        .is("web_id", null).select("reservation").maybeSingle());
      return Boolean(changed);
    },
    async recordSource(scope: string, videoId: string, webId: number) {
      await result(() => client.from(SOURCES).upsert({ server_id: serverId, provider_scope: scope, video_id: videoId, reservation: crypto.randomUUID(), web_id: webId },
        { onConflict: "server_id,provider_scope,video_id", ignoreDuplicates: true }));
      // A concurrent reconciler can only fill an empty reservation.
      await result(() => client.from(SOURCES).update({ web_id: webId }).eq("server_id", serverId).eq("provider_scope", scope).eq("video_id", videoId).is("web_id", null));
    },
    async releaseSource(scope: string, videoId: string, reservation: string) {
      await result(() => client.from(SOURCES).delete().eq("server_id", serverId).eq("provider_scope", scope).eq("video_id", videoId).eq("reservation", reservation).is("web_id", null));
    },
  };
}

export type ImportStore = ReturnType<typeof importStore>;
