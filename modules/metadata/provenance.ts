import type { ItemId } from "../domain/ids.ts";
import { catalogConnection, catalogResult } from "../media-items/cloud-catalog.ts";

export interface MetadataValue { itemId: ItemId; field: string; language: string; value: unknown; provider: string; confidence: number; providerRevision: string | null; fetchedAt: string; selected: boolean; updatedAt: string }

/** Selected catalog metadata in Supabase. The database argument is unused and goes in the final cleanup. */
export class D1MetadataProvenanceRepository {
  constructor(_database?: D1Database) {}
  async selected(itemId: ItemId) {
    const { client, serverId } = catalogConnection();
    const rows = await catalogResult(() => client.from("novi_catalog_metadata").select("field,language,value_json,provider,fetched_at").eq("server_id", serverId).eq("item_id", itemId).eq("selected", true));
    return (rows || []).map((row) => ({ field: row.field as string, language: row.language as string, valueJson: JSON.stringify(row.value_json), value: row.value_json as unknown, provider: row.provider as string, fetchedAt: new Date(row.fetched_at).toISOString() }));
  }
}

export function chooseMetadataValue(values: MetadataValue[], lockedFields: Set<string>, localProviders = new Set(["local", "user"])) {
  return [...values].sort((left, right) => Number(lockedFields.has(right.field)) - Number(lockedFields.has(left.field)) || Number(localProviders.has(right.provider)) - Number(localProviders.has(left.provider)) || Number(right.selected) - Number(left.selected) || right.confidence - left.confidence || Date.parse(right.fetchedAt) - Date.parse(left.fetchedAt))[0] ?? null;
}
