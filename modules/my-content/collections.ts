import { createClient } from "@supabase/supabase-js";
import { cloudConfigurationConnection } from "../settings/server-configuration.ts";

/** One video in a collection; `title` overrides the name taken from the file. */
export interface CollectionItemRef { kind: "web"; id: number; fileId: number; title?: string }
export interface CustomCollection { id: string; name: string; description: string; position: number; items: CollectionItemRef[]; updatedAt: string }

export class CollectionStorageError extends Error {
  readonly status = 503;
  readonly code = "collection_storage_unavailable";
  /** True when the table or function does not exist yet, i.e. the migration has not been run. */
  readonly missingTable: boolean;
  constructor(missingTable = false) { super("My Content collections are unavailable. Check the collections migration and deployment credentials."); this.name = "CollectionStorageError"; this.missingTable = missingTable; }
}
/** Another change kept landing between reading and writing the collection; nothing was written. */
export class CollectionConflictError extends Error {
  readonly status = 409;
  readonly code = "collection_conflict";
  constructor() { super("This collection was changed at the same moment. Try again."); this.name = "CollectionConflictError"; }
}
export class CollectionInputError extends Error {
  readonly status = 400;
  readonly code = "invalid_collection";
  constructor(message: string) { super(message); this.name = "CollectionInputError"; }
}

const TABLE = "novi_custom_collections";
const COLUMNS = "id,name,description,position,items,updated_at";
const MAX_COLLECTIONS = 100;
const MAX_ITEMS = 500;
interface CollectionRow { id: string; name: string; description: string | null; position: number; items: unknown; updated_at: string }

/** Service-role Supabase access for this deployment's server; shared with collection artwork. */
export function connection() {
  try {
    const { url, secret, serverId } = cloudConfigurationConnection();
    return { serverId, client: createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }) };
  } catch { throw new CollectionStorageError(); }
}
export async function result<T>(operation: () => PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  let failure: unknown;
  try { const { data, error } = await operation(); if (!error) return data; failure = error; }
  catch (error) { failure = error; }
  // 42P01: undefined table; PGRST205/PGRST202: table or function absent from PostgREST's schema.
  throw new CollectionStorageError(["42P01", "PGRST205", "PGRST202"].includes(String((failure as { code?: unknown })?.code)));
}

const refKey = (ref: CollectionItemRef) => `${ref.id}:${ref.fileId}`;
const integer = (value: unknown, minimum: number) => typeof value === "number" && Number.isSafeInteger(value) && value >= minimum;

export function parseCollectionInput(value: unknown, partial: boolean): { name?: string; description?: string; items?: CollectionItemRef[] } {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new CollectionInputError("Send the collection as a JSON object.");
  const input = value as Record<string, unknown>; const parsed: { name?: string; description?: string; items?: CollectionItemRef[] } = {};
  if (input.name !== undefined || !partial) {
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name || name.length > 120) throw new CollectionInputError("Give the collection a name of 1–120 characters.");
    parsed.name = name;
  }
  if (input.description !== undefined) {
    if (typeof input.description !== "string" || input.description.trim().length > 1000) throw new CollectionInputError("Keep the description to 1,000 characters.");
    parsed.description = input.description.trim();
  }
  if (input.items !== undefined) {
    if (!Array.isArray(input.items) || input.items.length > MAX_ITEMS) throw new CollectionInputError(`A collection holds up to ${MAX_ITEMS} videos.`);
    const seen = new Set<string>();
    parsed.items = input.items.map((entry): CollectionItemRef => {
      const item = entry as Record<string, unknown> | null;
      if (!item || item.kind !== "web" || !integer(item.id, 1) || !integer(item.fileId, 0)) throw new CollectionInputError("Each collection item must be a saved web video.");
      const key = `${item.id}:${item.fileId}`;
      if (seen.has(key)) throw new CollectionInputError("A video can appear in a collection only once.");
      seen.add(key);
      const title = item.title === undefined ? "" : typeof item.title === "string" ? item.title.trim() : null;
      if (title === null || title.length > 200) throw new CollectionInputError("Keep custom video titles to 200 characters.");
      return { kind: "web", id: item.id as number, fileId: item.fileId as number, ...(title ? { title } : {}) };
    });
  }
  return parsed;
}

/**
 * Stored items one entry at a time: valid references (first copy of each) and the raw
 * entries that could not be read. Writes were validated, so `unreadable` is normally empty;
 * it is kept so a later change never erases entries this version does not understand.
 */
function storedItems(value: unknown): { items: CollectionItemRef[]; unreadable: unknown[] } {
  const items: CollectionItemRef[] = [], unreadable: unknown[] = [], seen = new Set<string>();
  for (const entry of Array.isArray(value) ? value : []) {
    let ref: CollectionItemRef | undefined;
    try { ref = parseCollectionInput({ items: [entry] }, true).items?.[0]; } catch { ref = undefined; }
    if (!ref) { unreadable.push(entry); continue; }
    if (seen.has(refKey(ref))) continue;
    seen.add(refKey(ref)); items.push(ref);
  }
  return { items, unreadable };
}

function mapRow(row: CollectionRow): CustomCollection {
  return { id: row.id, name: row.name, description: row.description ?? "", position: row.position, items: storedItems(row.items).items, updatedAt: row.updated_at };
}

async function rows(): Promise<CustomCollection[]> {
  const { client, serverId } = connection();
  const data = await result(() => client.from(TABLE).select(COLUMNS).eq("server_id", serverId).order("position", { ascending: true }).order("name", { ascending: true }).order("id", { ascending: true }).limit(MAX_COLLECTIONS + 1));
  return (data as CollectionRow[]).map(mapRow);
}

export async function listCollections(): Promise<CustomCollection[]> { return rows(); }

export async function createCollection(input: { name: string; description?: string }, createdBy: string): Promise<CustomCollection> {
  const existing = await rows();
  if (existing.length >= MAX_COLLECTIONS) throw new CollectionInputError(`You can have up to ${MAX_COLLECTIONS} collections.`);
  const { client, serverId } = connection();
  const position = existing.reduce((highest, entry) => Math.max(highest, entry.position), -1) + 1;
  const created = await result(() => client.from(TABLE).insert({ server_id: serverId, name: input.name, description: input.description ?? "", position, items: [], created_by: createdBy }).select(COLUMNS));
  const row = (created as CollectionRow[])[0];
  if (!row) throw new CollectionStorageError();
  return mapRow(row);
}

export async function updateCollection(id: string, input: { name?: string; description?: string; items?: CollectionItemRef[] }): Promise<CustomCollection | null> {
  const { client, serverId } = connection();
  const changes = { ...input, updated_at: new Date().toISOString() };
  const updated = await result(() => client.from(TABLE).update(changes).eq("server_id", serverId).eq("id", id).select(COLUMNS));
  const row = (updated as CollectionRow[])[0];
  return row ? mapRow(row) : null;
}

export async function deleteCollection(id: string): Promise<boolean> {
  const { client, serverId } = connection();
  const deleted = await result(() => client.from(TABLE).delete().eq("server_id", serverId).eq("id", id).select("id"));
  return (deleted as unknown[]).length > 0;
}

/** "web:12:0" → its collection reference; null for anything else. */
export function itemRef(id: unknown): CollectionItemRef | null {
  const match = typeof id === "string" ? /^web:([1-9]\d{0,14}):(\d{1,15})$/.exec(id) : null;
  return match ? { kind: "web", id: Number(match[1]), fileId: Number(match[2]) } : null;
}

/** `add`/`remove` as lists of item IDs ("web:12:0"); at least one, at most 500 each. */
export function parseItemChanges(value: unknown): { add: CollectionItemRef[]; remove: CollectionItemRef[] } {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!input) throw new CollectionInputError("Send the videos to add or remove as a JSON object.");
  const list = (field: "add" | "remove") => {
    const entries = input[field] ?? [];
    if (!Array.isArray(entries) || entries.length > MAX_ITEMS) throw new CollectionInputError(`Change up to ${MAX_ITEMS} videos at once.`);
    return entries.map((entry) => { const ref = itemRef(entry); if (!ref) throw new CollectionInputError("Each video must be a saved web video."); return ref; });
  };
  const changes = { add: list("add"), remove: list("remove") };
  if (!changes.add.length && !changes.remove.length) throw new CollectionInputError("Choose at least one video to add or remove.");
  return changes;
}

/** Adds videos to the end (skipping ones already there) and removes others, keeping the rest in order. */
export function changedItems(items: CollectionItemRef[], add: CollectionItemRef[], remove: CollectionItemRef[]): CollectionItemRef[] {
  const removed = new Set(remove.map(refKey));
  const kept = items.filter((ref) => !removed.has(refKey(ref)));
  const present = new Set(kept.map(refKey));
  for (const ref of add) if (!present.has(refKey(ref)) && !removed.has(refKey(ref))) { kept.push(ref); present.add(refKey(ref)); }
  if (kept.length > MAX_ITEMS) throw new CollectionInputError(`A collection holds up to ${MAX_ITEMS} videos.`);
  return kept;
}

const WRITE_ATTEMPTS = 3;

/**
 * Applies `change` to the collection's current items and writes them only over the version
 * it read (matching updated_at). When another edit lands in between, it rereads and applies
 * the change again, so neither edit is lost. Entries that could not be read are written back
 * untouched. Null when the collection is gone, or when `change` returns null (nothing to do).
 */
async function changeItems(id: string, change: (items: CollectionItemRef[]) => CollectionItemRef[] | null, initial?: CollectionRow): Promise<CustomCollection | null> {
  const { client, serverId } = connection();
  let row = initial;
  for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
    if (!row) {
      const found = await result(() => client.from(TABLE).select(COLUMNS).eq("server_id", serverId).eq("id", id).limit(1));
      row = (found as CollectionRow[])[0];
      if (!row) return null;
    }
    const stored = storedItems(row.items);
    const items = change(stored.items);
    if (!items) return null;
    if (items.length + stored.unreadable.length > MAX_ITEMS) throw new CollectionInputError(`A collection holds up to ${MAX_ITEMS} videos.`);
    const version = row.updated_at;
    const updated = await result(() => client.from(TABLE).update({ items: [...items, ...stored.unreadable], updated_at: new Date().toISOString() })
      .eq("server_id", serverId).eq("id", id).eq("updated_at", version).select(COLUMNS));
    const saved = (updated as CollectionRow[])[0];
    if (saved) return mapRow(saved);
    row = undefined; // Changed or deleted since it was read: look again.
  }
  throw new CollectionConflictError();
}

export async function changeCollectionItems(id: string, add: CollectionItemRef[], remove: CollectionItemRef[]): Promise<CustomCollection | null> {
  return changeItems(id, (items) => changedItems(items, add, remove));
}

/** Takes one video out of every collection that lists it; returns how many changed. */
export async function removeFromAllCollections(ref: CollectionItemRef): Promise<number> {
  const { client, serverId } = connection();
  const listed = await result(() => client.from(TABLE).select(COLUMNS).eq("server_id", serverId).limit(MAX_COLLECTIONS + 1)) as CollectionRow[];
  const lists = (items: CollectionItemRef[]) => items.some((item) => refKey(item) === refKey(ref));
  let changed = 0;
  for (const row of listed) {
    if (!lists(storedItems(row.items).items)) continue;
    const saved = await changeItems(row.id, (items) => lists(items) ? changedItems(items, [], [ref]) : null, row);
    if (saved) changed += 1;
  }
  return changed;
}

/** Moves one place up or down in a single database transaction; at either end nothing changes. */
export async function moveCollection(id: string, direction: "up" | "down"): Promise<CustomCollection[] | null> {
  const { client, serverId } = connection();
  const moved = await result(() => client.rpc("novi_move_custom_collection", { p_server_id: serverId, p_id: id, p_direction: direction }));
  const list = (moved as CollectionRow[] | null) ?? [];
  return list.length ? list.map(mapRow) : null;
}
