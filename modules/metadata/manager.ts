import { newOpaqueId } from "../domain/ids.ts";
import { eventId } from "../domain/ids.ts";
import { commitWithEvent } from "../events/outbox-repository.ts";
import type { LibraryItem } from "../media-items/types.ts";
import type { MetadataProvider, ProviderContext } from "./provider.ts";
import { D1MetadataProvenanceRepository, chooseMetadataValue, type MetadataValue } from "./provenance.ts";
import { bridgeCatalogEvents, catalogConnection, catalogResult, cloudCatalogEnabled } from "../media-items/cloud-catalog.ts";
import { wakeBackgroundWork } from "../tasks/wake.ts";

export class MetadataManager {
  private readonly providers: MetadataProvider[] = [];
  private readonly database: D1Database; constructor(database: D1Database) { this.database = database; }
  register(provider: MetadataProvider) { if (this.providers.some((candidate) => candidate.providerId === provider.providerId)) throw new Error(`Duplicate metadata provider: ${provider.providerId}`); this.providers.push(provider); this.providers.sort((a, b) => a.order - b.order); return this; }
  async refresh(item: LibraryItem, context: ProviderContext, lockedFields = new Set<string>()) {
    const candidates: MetadataValue[] = []; const failures: Array<{ provider: string; detail: string }> = [];
    for (const provider of this.providers.filter((candidate) => candidate.supports(item.kind))) {
      try { const result = await provider.refresh(item, context); for (const [field, value] of Object.entries(result.values)) candidates.push({ itemId: item.id, field, language: context.language, value, provider: provider.providerId, confidence: 1, providerRevision: result.providerRevision, fetchedAt: result.fetchedAt, selected: false, updatedAt: new Date().toISOString() }); }
      catch (error) { failures.push({ provider: provider.providerId, detail: error instanceof Error ? error.message : "Metadata refresh failed." }); }
    }
    const selected = new Map<string, MetadataValue>(); for (const candidate of candidates) { const key = `${candidate.field}:${candidate.language}`; const winner = chooseMetadataValue([...(selected.get(key) ? [selected.get(key)!] : []), candidate], lockedFields); if (winner) selected.set(key, winner); }
    for (const candidate of candidates) candidate.selected = selected.get(`${candidate.field}:${candidate.language}`) === candidate;
    if (!candidates.length) return { updated: false, values: await new D1MetadataProvenanceRepository(this.database).selected(item.id), failures };
    const repository = new D1MetadataProvenanceRepository(this.database); const stamp = new Date().toISOString();
    const fields = [...new Set(candidates.map((value) => value.field))];
    if (cloudCatalogEnabled()) {
      const { client, serverId } = catalogConnection();
      const event = { id: eventId(newOpaqueId("event", "EventId")), type: "library-item-updated.v1", occurredAt: stamp, aggregateType: "library-item", aggregateId: item.id, actorUserId: null, correlationId: crypto.randomUUID(), payload: { itemId: item.id, fields: [...selected.keys()] } };
      await catalogResult(() => client.rpc("novi_replace_catalog_metadata", { p_server_id: serverId, p_item_id: item.id, p_values: candidates.map((value) => ({ field: value.field, language: value.language, value_json: value.value, provider: value.provider, confidence: Math.max(0, Math.min(1, value.confidence)), provider_revision: value.providerRevision, fetched_at: value.fetchedAt, selected: value.selected, updated_at: value.updatedAt })), p_event: event }));
      // The cloud event survives a bridge failure for the existing dispatcher.
      try { await bridgeCatalogEvents(this.database); } catch { /* Retried by events.dispatch. */ }
      wakeBackgroundWork("tasks");
      return { updated: true, values: [...selected.values()], failures };
    }
    const placeholders = fields.map(() => "?").join(",");
    await commitWithEvent(this.database, [this.database.prepare(`UPDATE metadata_values SET selected = 0, updated_at = ? WHERE item_id = ? AND language = ? AND field IN (${placeholders})`).bind(stamp, item.id, context.language, ...fields), ...candidates.map((value) => repository.statement(value)), this.database.prepare("UPDATE library_items SET metadata_revision = metadata_revision + 1, updated_at = ? WHERE id = ?").bind(stamp, item.id)], { id: eventId(newOpaqueId("event", "EventId")), type: "library-item-updated.v1", occurredAt: stamp, aggregateType: "library-item", aggregateId: item.id, actorUserId: null, correlationId: crypto.randomUUID(), payload: { itemId: item.id, fields: [...selected.keys()] } });
    return { updated: true, values: [...selected.values()], failures };
  }
}
