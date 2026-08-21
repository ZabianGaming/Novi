import { assertSafeIndexerUrl } from "./network-policy";
import { getIndexerConfigurations } from "./config";
import { getRuntimeBindings } from "../runtime";
import { ensureNoviSchema } from "../persistence";
import type { IndexerConfiguration, IndexerProtocol } from "./types";
import { nativeIndexerDefaults, type NativeIndexer } from "./native";

interface StoredRow { id: string; name: string; protocol: string; base_url: string; encrypted_api_key: string; enabled: number; priority: number; categories: string; allow_private_address: number; }
export interface IndexerConfigurationInput { id: string; definitionId: string; name: string; protocol: IndexerProtocol; baseUrl: string; apiKey: string; enabled: boolean; priority: number; categories: number[]; allowPrivateAddress: boolean; }

export async function resolveIndexerConfigurations(): Promise<IndexerConfiguration[]> {
  const configured = getIndexerConfigurations();
  const database = databaseBinding();
  const key = encryptionSecret();
  if (!database || !key) return configured;
  try {
    await ensureNoviSchema(database);
    const result = await database.prepare("SELECT id, name, protocol, base_url, encrypted_api_key, enabled, priority, categories, allow_private_address FROM indexer_configurations ORDER BY priority, name").all<StoredRow>();
    const stored = await Promise.all((result.results ?? []).map((row) => fromRow(row, key)));
    const ids = new Set(stored.map((item) => item.id));
    return [...stored, ...configured.filter((item) => !ids.has(item.id))];
  } catch {
    return configured;
  }
}

export async function listSanitizedConfigurations() {
  const [connected, native] = await Promise.all([resolveIndexerConfigurations(), resolveNativeIndexers()]);
  return [
    ...native.map((configuration) => ({ ...configuration, protocol: "native" as const, endpoint: "Built-in provider adapter", credentialsConfigured: true, localEndpoint: false })),
    ...connected.map(({ apiKey, baseUrl, allowPrivateAddress, ...configuration }) => ({ ...configuration, endpoint: redactEndpoint(baseUrl), credentialsConfigured: Boolean(apiKey), localEndpoint: allowPrivateAddress })),
  ];
}

export async function resolveNativeIndexers(): Promise<NativeIndexer[]> {
  const database = databaseBinding();
  if (!database) return [...nativeIndexerDefaults];
  try {
    await ensureNoviSchema(database);
    const result = await database.prepare("SELECT id, enabled, priority FROM native_indexer_settings").all<{ id: string; enabled: number; priority: number }>();
    const settings = new Map((result.results ?? []).map((row) => [row.id, row]));
    return nativeIndexerDefaults.map((provider) => { const saved = settings.get(provider.id); return saved ? { ...provider, enabled: saved.enabled === 1, priority: saved.priority } : { ...provider }; });
  } catch { return [...nativeIndexerDefaults]; }
}

export async function saveIndexerConfiguration(input: IndexerConfigurationInput) {
  const database = databaseBinding();
  const key = encryptionSecret();
  if (!database) throw new IndexerStoreError("Persistent settings storage is unavailable.", 503, "settings_storage_unavailable");
  if (!key) throw new IndexerStoreError("Indexer credential encryption is not configured.", 503, "settings_encryption_unavailable");
  validate(input);
  await ensureNoviSchema(database);
  const now = new Date().toISOString();
  const encrypted = await encrypt(input.apiKey, key);
  await database.prepare(`INSERT INTO indexer_configurations (id, definition_id, name, protocol, base_url, encrypted_api_key, enabled, priority, categories, allow_private_address, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET definition_id = excluded.definition_id, name = excluded.name, protocol = excluded.protocol, base_url = excluded.base_url, encrypted_api_key = excluded.encrypted_api_key, enabled = excluded.enabled, priority = excluded.priority, categories = excluded.categories, allow_private_address = excluded.allow_private_address, updated_at = excluded.updated_at`)
    .bind(input.id, input.definitionId, input.name, input.protocol, input.baseUrl, encrypted, input.enabled ? 1 : 0, input.priority, JSON.stringify(input.categories), input.allowPrivateAddress ? 1 : 0, now, now).run();
}

export async function deleteIndexerConfiguration(id: string) {
  const database = databaseBinding();
  if (!database) throw new IndexerStoreError("Persistent settings storage is unavailable.", 503, "settings_storage_unavailable");
  await ensureNoviSchema(database);
  await database.prepare("DELETE FROM indexer_configurations WHERE id = ?").bind(id).run();
}

export async function setIndexerEnabled(id: string, enabled: boolean) {
  const database = databaseBinding();
  if (!database) throw new IndexerStoreError("Persistent settings storage is unavailable.", 503, "settings_storage_unavailable");
  await ensureNoviSchema(database);
  if (nativeIndexerDefaults.some((provider) => provider.id === id)) {
    const provider = nativeIndexerDefaults.find((item) => item.id === id)!;
    await database.prepare("INSERT INTO native_indexer_settings (id, enabled, priority, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at").bind(id, enabled ? 1 : 0, provider.priority, new Date().toISOString()).run();
    return;
  }
  const result = await database.prepare("UPDATE indexer_configurations SET enabled = ?, updated_at = ? WHERE id = ?").bind(enabled ? 1 : 0, new Date().toISOString(), id).run();
  if (!result.meta.changes) throw new IndexerStoreError("Indexer configuration was not found.", 404, "indexer_not_found");
}

export class IndexerStoreError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); this.name = "IndexerStoreError"; }
}

function databaseBinding(): D1Database | null { return getRuntimeBindings().DB || null; }
function encryptionSecret() { return process.env.NOVI_CONFIG_ENCRYPTION_KEY?.trim() || null; }
function validate(input: IndexerConfigurationInput) {
  if (!/^[a-z][a-z0-9-]{1,63}$/.test(input.id)) throw new IndexerStoreError("Indexer ID is invalid.", 400, "invalid_indexer_id");
  if (!input.name.trim() || input.name.length > 80) throw new IndexerStoreError("Indexer name is invalid.", 400, "invalid_indexer_name");
  if (input.protocol !== "torznab" && input.protocol !== "newznab") throw new IndexerStoreError("Only Torznab and Newznab endpoints can be connected.", 400, "invalid_indexer_protocol");
  if (!input.apiKey.trim() || input.apiKey.length > 512) throw new IndexerStoreError("An API key is required.", 400, "invalid_indexer_key");
  if (!Number.isInteger(input.priority) || input.priority < 1 || input.priority > 100) throw new IndexerStoreError("Priority must be between 1 and 100.", 400, "invalid_indexer_priority");
  try { assertSafeIndexerUrl(input.baseUrl, input.allowPrivateAddress); } catch (error) { throw new IndexerStoreError(error instanceof Error ? error.message : "Indexer URL is invalid.", 400, "invalid_indexer_url"); }
}

async function fromRow(row: StoredRow, secret: string): Promise<IndexerConfiguration> {
  let categories: number[] = [];
  try { const value = JSON.parse(row.categories); if (Array.isArray(value)) categories = value.filter((item): item is number => Number.isSafeInteger(item) && item > 0); } catch { categories = []; }
  return { id: row.id, name: row.name, protocol: row.protocol as IndexerProtocol, baseUrl: row.base_url, apiKey: await decrypt(row.encrypted_api_key, secret), enabled: row.enabled === 1, priority: row.priority, categories, allowPrivateAddress: row.allow_private_address === 1 };
}

async function cryptoKey(secret: string) { return crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]); }
async function encrypt(value: string, secret: string) { const iv = crypto.getRandomValues(new Uint8Array(12)); const bytes = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await cryptoKey(secret), new TextEncoder().encode(value))); return `${base64(iv)}.${base64(bytes)}`; }
async function decrypt(value: string, secret: string) { const [rawIv, rawBytes] = value.split("."); if (!rawIv || !rawBytes) throw new Error("Invalid encrypted credential"); const bytes = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unbase64(rawIv) }, await cryptoKey(secret), unbase64(rawBytes)); return new TextDecoder().decode(bytes); }
function base64(value: Uint8Array) { let binary = ""; for (const byte of value) binary += String.fromCharCode(byte); return btoa(binary); }
function unbase64(value: string) { return Uint8Array.from(atob(value), (character) => character.charCodeAt(0)); }
function redactEndpoint(value: string) { try { const url = new URL(value); return `${url.protocol}//${url.host}${url.pathname}`; } catch { return "Configured endpoint"; } }
