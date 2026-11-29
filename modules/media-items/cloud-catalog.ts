import { maintenanceFetchOptions } from "../tasks/cloud-context.ts";
import { createClient } from "@supabase/supabase-js";
import { cloudConfigurationConnection } from "../settings/server-configuration.ts";
import { itemId } from "../domain/ids.ts";
import type { LibraryItem } from "./types.ts";
import { ensureNoviSchema } from "../persistence.ts";
import { D1OutboxRepository } from "../events/outbox-repository.ts";
import type { DomainEvent } from "../events/types.ts";
import { cloudEventsEnabled, eventRpc } from "../events/cloud-store.ts";
import { wakeBackgroundWork } from "../tasks/wake.ts";

export class CatalogStorageError extends Error {
  readonly status = 503;
  readonly code = "catalog_storage_unavailable";
  constructor() { super("Supabase catalog storage is unavailable. Check the catalog migration and deployment credentials."); }
}

export function cloudCatalogEnabled() {
  const mode = process.env.NOVI_CATALOG_STORE || "local";
  if (mode !== "local" && mode !== "supabase") throw new Error("NOVI_CATALOG_STORE must be local or supabase.");
  return mode === "supabase";
}

export function catalogConnection(fetcher?: typeof fetch) {
  const { url, secret, serverId } = cloudConfigurationConnection();
  const options = maintenanceFetchOptions(serverId, fetcher);
  return { serverId, client: createClient(url, secret, { ...options, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }) };
}

export async function catalogResult<T>(operation: () => PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  try { const result = await operation(); if (result.error) throw result.error; return result.data; }
  catch { throw new CatalogStorageError(); }
}

export interface CatalogItemRow {
  id: string; kind: LibraryItem["kind"]; parent_id: string | null; preferred_title: string; sort_title: string;
  year: number | null; index_number: number | null; parent_index_number: number | null; runtime_seconds: number | null;
  state: LibraryItem["state"]; metadata_revision: number; created_at: string; updated_at: string;
}
export type CatalogItemInput = Pick<CatalogItemRow, "id" | "kind" | "preferred_title" | "sort_title" | "state"> & Partial<CatalogItemRow> & { preserve_title?: boolean };
export interface CatalogExternalInput { item_id: string; provider: string; external_id: string; created_at?: string; updated_at?: string }
export function mapCatalogItem(row: CatalogItemRow): LibraryItem {
  return { id: itemId(row.id), kind: row.kind, parentId: row.parent_id ? itemId(row.parent_id) : null, preferredTitle: row.preferred_title, sortTitle: row.sort_title, year: row.year, indexNumber: row.index_number, parentIndexNumber: row.parent_index_number, runtimeSeconds: row.runtime_seconds, state: row.state, metadataRevision: row.metadata_revision, createdAt: new Date(row.created_at).toISOString(), updatedAt: new Date(row.updated_at).toISOString() };
}

export async function upsertCloudCatalog(items: CatalogItemInput[], externalIds: CatalogExternalInput[] = []) {
  const { client, serverId } = catalogConnection();
  await catalogResult(() => client.rpc("novi_upsert_catalog", { p_server_id: serverId, p_items: items, p_external_ids: externalIds }));
  wakeBackgroundWork("tasks");
}

/** Local source/session foreign keys still need identities until their own phase.
 * These placeholders are never read as catalog data in cloud mode. */
export function catalogIdentityStatements(database: D1Database, items: CatalogItemInput[]) {
  const now = new Date().toISOString();
  return items.map((item) => database.prepare("INSERT INTO library_items (id,kind,parent_id,preferred_title,sort_title,state,metadata_revision,created_at,updated_at) VALUES (?,?,NULL,'Cloud catalog item','cloud catalog item','active',1,?,?) ON CONFLICT(id) DO NOTHING").bind(item.id, item.kind, item.created_at || now, item.updated_at || now));
}

export async function commitCatalogRegistration(database: D1Database, items: CatalogItemInput[], externalIds: CatalogExternalInput[], localCatalog: D1PreparedStatement[], localSources: D1PreparedStatement[]) {
  if (!cloudCatalogEnabled()) { await database.batch([...localCatalog, ...localSources]); return; }
  // Cloud commits first. A local failure can leave a harmless catalog item with
  // no source, and retry repairs it. A cloud failure never publishes a new source.
  await upsertCloudCatalog(items.map((item) => ({ ...item, preserve_title: ["movie", "series", "episode"].includes(item.kind) })), externalIds);
  await database.batch([...catalogIdentityStatements(database, items), ...localSources]);
}

export async function cloudCatalogExternalIds(id: string) {
  const { client, serverId } = catalogConnection();
  const data = await catalogResult(() => client.from("novi_catalog_external_ids").select("provider,external_id").eq("server_id", serverId).eq("item_id", id));
  return (data || []).map((row) => ({ provider: row.provider as string, externalId: row.external_id as string }));
}

export async function staleCloudCatalogItems(cutoff: string) {
  const { client, serverId } = catalogConnection();
  return (await catalogResult(() => client.rpc("novi_stale_catalog_items", { p_server_id: serverId, p_cutoff: cutoff, p_limit: 50 }))) as Array<{ id: string }>;
}

/** Catalog changes are recorded in the same PostgreSQL transaction as metadata.
 * Bridge to the existing local dispatcher with idempotent inserts before ack. */
export async function bridgeCatalogEvents(database: D1Database) {
  if (cloudEventsEnabled()) { await eventRpc("novi_bridge_catalog_events"); return; }
  const { client, serverId } = catalogConnection();
  const rows = await catalogResult(() => client.from("novi_catalog_events").select("id,event").eq("server_id", serverId).is("delivered_at", null).order("created_at").order("id").limit(50));
  if (!rows?.length) return;
  await ensureNoviSchema(database);
  const outbox = new D1OutboxRepository(database);
  for (const row of rows) {
    const event = row.event as unknown as DomainEvent;
    // Existing event IDs are the durable acknowledgement if a prior attempt
    // committed locally but failed before marking its cloud record delivered.
    const exists = await database.prepare("SELECT id FROM event_outbox WHERE id = ?").bind(row.id).first();
    if (!exists) {
      try { await outbox.enqueue(event); }
      catch (error) { if (!await database.prepare("SELECT id FROM event_outbox WHERE id = ?").bind(row.id).first()) throw error; }
    }
    await catalogResult(() => client.from("novi_catalog_events").update({ delivered_at: new Date().toISOString() }).eq("server_id", serverId).eq("id", row.id));
  }
}
