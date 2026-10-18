import { ensureNoviSchema } from "../persistence.ts";
import { itemId, type ItemId } from "../domain/ids.ts";
import type { ExternalId, LibraryItem, LibraryItemKind, LibraryItemRepository, LibraryItemState } from "./types.ts";
import { CatalogStorageError, catalogConnection, catalogResult, cloudCatalogEnabled, mapCatalogItem, upsertCloudCatalog, type CatalogItemRow } from "./cloud-catalog.ts";

interface ItemRow {
  id: string; kind: LibraryItemKind; parentId: string | null; preferredTitle: string; sortTitle: string;
  year: number | null; indexNumber: number | null; parentIndexNumber: number | null; runtimeSeconds: number | null;
  state: LibraryItemState; metadataRevision: number; createdAt: string; updatedAt: string;
}

const SELECT_ITEM = `SELECT id, kind, parent_id AS parentId, preferred_title AS preferredTitle, sort_title AS sortTitle,
  year, index_number AS indexNumber, parent_index_number AS parentIndexNumber, runtime_seconds AS runtimeSeconds,
  state, metadata_revision AS metadataRevision, created_at AS createdAt, updated_at AS updatedAt FROM library_items`;

function mapItem(row: ItemRow): LibraryItem {
  return { ...row, id: itemId(row.id), parentId: row.parentId ? itemId(row.parentId) : null };
}

export class D1LibraryItemRepository implements LibraryItemRepository {
  private readonly binding?: D1Database;
  constructor(database?: D1Database) { this.binding = database; }
  private get database(): D1Database { if (!this.binding) throw new CatalogStorageError(); return this.binding; }

  async get(id: ItemId) {
    if (cloudCatalogEnabled()) {
      const { client, serverId } = catalogConnection();
      const row = await catalogResult(() => client.from("novi_catalog_items").select("*").eq("server_id", serverId).eq("id", id).maybeSingle());
      return row ? mapCatalogItem(row as CatalogItemRow) : null;
    }
    await ensureNoviSchema(this.database);
    const row = await this.database.prepare(`${SELECT_ITEM} WHERE id = ?`).bind(id).first<ItemRow>();
    return row ? mapItem(row) : null;
  }

  async findByExternalId(provider: string, externalId: string) {
    if (cloudCatalogEnabled()) {
      const { client, serverId } = catalogConnection();
      const row = await catalogResult(() => client.from("novi_catalog_external_ids").select("item_id").eq("server_id", serverId).eq("provider", provider).eq("external_id", externalId).maybeSingle());
      return row ? this.get(itemId(row.item_id)) : null;
    }
    await ensureNoviSchema(this.database);
    const row = await this.database.prepare(`${SELECT_ITEM} WHERE id = (SELECT item_id FROM external_ids WHERE provider = ? AND external_id = ?)`).bind(provider, externalId).first<ItemRow>();
    return row ? mapItem(row) : null;
  }

  async listChildren(parentId: ItemId) {
    if (cloudCatalogEnabled()) {
      const { client, serverId } = catalogConnection();
      const items: LibraryItem[] = [];
      for (let offset = 0; ; offset += 500) {
        const rows = await catalogResult(() => client.from("novi_catalog_items").select("*").eq("server_id", serverId).eq("parent_id", parentId).order("parent_index_number", { nullsFirst: true }).order("index_number", { nullsFirst: true }).order("sort_title").order("id").range(offset, offset + 499));
        items.push(...(rows || []).map((row) => mapCatalogItem(row as CatalogItemRow)));
        if (!rows || rows.length < 500) return items;
      }
    }
    await ensureNoviSchema(this.database);
    const rows = await this.database.prepare(`${SELECT_ITEM} WHERE parent_id = ? ORDER BY parent_index_number, index_number, sort_title`).bind(parentId).all<ItemRow>();
    return rows.results.map(mapItem);
  }

  async upsert(item: LibraryItem) {
    if (cloudCatalogEnabled()) {
      await upsertCloudCatalog([{ id: item.id, kind: item.kind, parent_id: item.parentId, preferred_title: item.preferredTitle, sort_title: item.sortTitle, year: item.year, index_number: item.indexNumber, parent_index_number: item.parentIndexNumber, runtime_seconds: item.runtimeSeconds, state: item.state, metadata_revision: item.metadataRevision, created_at: item.createdAt, updated_at: item.updatedAt }]);
      return;
    }
    await ensureNoviSchema(this.database);
    await this.database.prepare(`INSERT INTO library_items (id, kind, parent_id, preferred_title, sort_title, year, index_number, parent_index_number, runtime_seconds, state, metadata_revision, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, parent_id=excluded.parent_id, preferred_title=excluded.preferred_title, sort_title=excluded.sort_title, year=excluded.year, index_number=excluded.index_number, parent_index_number=excluded.parent_index_number, runtime_seconds=excluded.runtime_seconds, state=excluded.state, metadata_revision=excluded.metadata_revision, updated_at=excluded.updated_at`)
      .bind(item.id, item.kind, item.parentId, item.preferredTitle, item.sortTitle, item.year, item.indexNumber, item.parentIndexNumber, item.runtimeSeconds, item.state, item.metadataRevision, item.createdAt, item.updatedAt).run();
  }

  async putExternalId(external: ExternalId) {
    if (cloudCatalogEnabled()) {
      await upsertCloudCatalog([], [{ item_id: external.itemId, provider: external.provider, external_id: external.externalId, created_at: external.createdAt, updated_at: external.updatedAt }]);
      return;
    }
    await ensureNoviSchema(this.database);
    await this.database.prepare(`INSERT INTO external_ids (item_id, provider, external_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(item_id, provider) DO UPDATE SET external_id=excluded.external_id, updated_at=excluded.updated_at`)
      .bind(external.itemId, external.provider, external.externalId, external.createdAt, external.updatedAt).run();
  }
}
