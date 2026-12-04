import { itemId, type ItemId } from "../domain/ids.ts";
import type { ExternalId, LibraryItem, LibraryItemRepository } from "./types.ts";
import { catalogConnection, catalogResult, mapCatalogItem, upsertCloudCatalog, type CatalogItemRow } from "./cloud-catalog.ts";

/** The Supabase catalog. The database argument is unused and goes in the final cleanup. */
export class D1LibraryItemRepository implements LibraryItemRepository {
  constructor(_database?: D1Database) {}

  async get(id: ItemId) {
    const { client, serverId } = catalogConnection();
    const row = await catalogResult(() => client.from("novi_catalog_items").select("*").eq("server_id", serverId).eq("id", id).maybeSingle());
    return row ? mapCatalogItem(row as CatalogItemRow) : null;
  }

  async findByExternalId(provider: string, externalId: string) {
    const { client, serverId } = catalogConnection();
    const row = await catalogResult(() => client.from("novi_catalog_external_ids").select("item_id").eq("server_id", serverId).eq("provider", provider).eq("external_id", externalId).maybeSingle());
    return row ? this.get(itemId(row.item_id)) : null;
  }

  async listChildren(parentId: ItemId) {
    const { client, serverId } = catalogConnection();
    const items: LibraryItem[] = [];
    for (let offset = 0; ; offset += 500) {
      const rows = await catalogResult(() => client.from("novi_catalog_items").select("*").eq("server_id", serverId).eq("parent_id", parentId).order("parent_index_number", { nullsFirst: true }).order("index_number", { nullsFirst: true }).order("sort_title").order("id").range(offset, offset + 499));
      items.push(...(rows || []).map((row) => mapCatalogItem(row as CatalogItemRow)));
      if (!rows || rows.length < 500) return items;
    }
  }

  async upsert(item: LibraryItem) {
    await upsertCloudCatalog([{ id: item.id, kind: item.kind, parent_id: item.parentId, preferred_title: item.preferredTitle, sort_title: item.sortTitle, year: item.year, index_number: item.indexNumber, parent_index_number: item.parentIndexNumber, runtime_seconds: item.runtimeSeconds, state: item.state, metadata_revision: item.metadataRevision, created_at: item.createdAt, updated_at: item.updatedAt }]);
  }

  async putExternalId(external: ExternalId) {
    await upsertCloudCatalog([], [{ item_id: external.itemId, provider: external.provider, external_id: external.externalId, created_at: external.createdAt, updated_at: external.updatedAt }]);
  }
}
