import { maintenanceFetchOptions } from "../tasks/cloud-context.ts";
import { createClient } from "@supabase/supabase-js";
import { cloudConfigurationConnection } from "../settings/server-configuration.ts";
import { itemId } from "../domain/ids.ts";
import type { LibraryItem } from "./types.ts";
import { eventRpc } from "../events/cloud-store.ts";

export class CatalogStorageError extends Error {
  readonly status = 503;
  readonly code = "catalog_storage_unavailable";
  constructor() { super("Supabase catalog storage is unavailable. Check the catalog migration and deployment credentials."); }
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
}

/** Catalog changes are recorded in the same PostgreSQL transaction as metadata;
 * the database bridges them into the event queue. */
export async function bridgeCatalogEvents(_database?: D1Database) {
  await eventRpc("novi_bridge_catalog_events");
}
