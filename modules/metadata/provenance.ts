import { ensureNoviSchema } from "../persistence.ts";
import type { ItemId } from "../domain/ids.ts";
import { catalogConnection, catalogResult, cloudCatalogEnabled } from "../media-items/cloud-catalog.ts";

export interface MetadataValue { itemId: ItemId; field: string; language: string; value: unknown; provider: string; confidence: number; providerRevision: string | null; fetchedAt: string; selected: boolean; updatedAt: string }

export class D1MetadataProvenanceRepository {
  private readonly database: D1Database; constructor(database: D1Database) { this.database = database; }
  statement(value: MetadataValue) { if (cloudCatalogEnabled()) throw new Error("Cloud catalog metadata must use its atomic replacement operation."); return this.database.prepare(`INSERT INTO metadata_values (item_id, field, language, value_json, provider, confidence, provider_revision, fetched_at, selected, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(item_id, field, language, provider) DO UPDATE SET value_json=excluded.value_json, confidence=excluded.confidence, provider_revision=excluded.provider_revision, fetched_at=excluded.fetched_at, selected=excluded.selected, updated_at=excluded.updated_at`)
    .bind(value.itemId, value.field, value.language, JSON.stringify(value.value), value.provider, Math.max(0, Math.min(1, value.confidence)), value.providerRevision, value.fetchedAt, value.selected ? 1 : 0, value.updatedAt); }
  async selected(itemId: ItemId) {
    if (cloudCatalogEnabled()) {
      const { client, serverId } = catalogConnection();
      const rows = await catalogResult(() => client.from("novi_catalog_metadata").select("field,language,value_json,provider,fetched_at").eq("server_id", serverId).eq("item_id", itemId).eq("selected", true));
      return (rows || []).map((row) => ({ field: row.field as string, language: row.language as string, valueJson: JSON.stringify(row.value_json), value: row.value_json as unknown, provider: row.provider as string, fetchedAt: new Date(row.fetched_at).toISOString() }));
    }
    await ensureNoviSchema(this.database); const rows = await this.database.prepare("SELECT field, language, value_json AS valueJson, provider, fetched_at AS fetchedAt FROM metadata_values WHERE item_id = ? AND selected = 1").bind(itemId).all<{ field: string; language: string; valueJson: string; provider: string; fetchedAt: string }>(); return rows.results.map((row) => ({ ...row, value: JSON.parse(row.valueJson) }));
  }
}

export function chooseMetadataValue(values: MetadataValue[], lockedFields: Set<string>, localProviders = new Set(["local", "user"])) {
  return [...values].sort((left, right) => Number(lockedFields.has(right.field)) - Number(lockedFields.has(left.field)) || Number(localProviders.has(right.provider)) - Number(localProviders.has(left.provider)) || Number(right.selected) - Number(left.selected) || right.confidence - left.confidence || Date.parse(right.fetchedAt) - Date.parse(left.fetchedAt))[0] ?? null;
}
