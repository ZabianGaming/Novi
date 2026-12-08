import { assertSafeIndexerUrl, assertStoredIndexerUrl } from "./network-policy.ts";
import { getIndexerConfigurations } from "./config.ts";
import { localIndexerSearch, serverStoreConfigured } from "../deployment/server-store.ts";
import type { IndexerConfiguration, IndexerProtocol } from "./types";
import { nativeIndexerDefaults, type NativeIndexer } from "./native.ts";
import { policyConnection, policyResult, policyRpc, PolicyStorageError } from "../settings/cloud-policy-store.ts";

interface StoredRow { id: string; name: string; protocol: string; base_url: string; encrypted_api_key: string; enabled: number; priority: number; categories: string; allow_private_address: number; }
interface IndexerConfigurationInput { id: string; definitionId: string; name: string; protocol: IndexerProtocol; baseUrl: string; apiKey: string; enabled: boolean; priority: number; categories: number[]; allowPrivateAddress: boolean; }

export async function resolveIndexerConfigurations(): Promise<IndexerConfiguration[]> {
  // Saved records are authoritative: never resurrect deleted providers from the
  // deployment JSON during an outage. Only a process with no server store (tests) reads it.
  if (!serverStoreConfigured() || localIndexerSearch()) return getIndexerConfigurations();
  try {
    const { client, serverId } = policyConnection();
    const rows = await policyResult(() => client.from("novi_indexer_configurations").select("id,name,protocol,base_url,encrypted_api_key,enabled,priority,categories,allow_private_address").eq("server_id", serverId).order("priority").order("name"));
    if (!rows) throw new PolicyStorageError();
    const key = encryptionSecret();
    if (rows.length && !key) throw new PolicyStorageError();
    return await Promise.all(rows.map((row) => fromRow({ ...row, enabled: row.enabled ? 1 : 0, allow_private_address: row.allow_private_address ? 1 : 0, categories: JSON.stringify(row.categories) }, key || "")));
  } catch { throw new PolicyStorageError(); }
}

export async function listSanitizedConfigurations() {
  const [connected, native] = await Promise.all([resolveIndexerConfigurations(), resolveNativeIndexers()]);
  return [
    ...native.map((configuration) => ({ ...configuration, protocol: "native" as const, endpoint: "Built-in provider adapter", credentialsConfigured: true, localEndpoint: false })),
    ...connected.map(({ apiKey, baseUrl, allowPrivateAddress, ...configuration }) => ({ ...configuration, endpoint: redactEndpoint(baseUrl), credentialsConfigured: Boolean(apiKey), localEndpoint: allowPrivateAddress })),
  ];
}

export async function resolveNativeIndexers(): Promise<NativeIndexer[]> {
  if (localIndexerSearch()) return nativeIndexerDefaults.filter((provider) => provider.id !== "audiobookbay").map((provider) => ({ ...provider }));
  if (!serverStoreConfigured()) return nativeIndexerDefaults.map((provider) => ({ ...provider }));
  const { client, serverId } = policyConnection();
  const rows = await policyResult(() => client.from("novi_native_indexer_settings").select("id,enabled,priority").eq("server_id", serverId));
  if (!rows) throw new PolicyStorageError();
  const settings = new Map(rows.map((row) => [row.id, row]));
  return nativeIndexerDefaults.map((provider) => { const saved = settings.get(provider.id); return saved ? { ...provider, enabled: saved.enabled, priority: saved.priority } : { ...provider }; });
}

export async function saveIndexerConfiguration(input: IndexerConfigurationInput) {
  assertSettingsStorage();
  validate(input);
  const key = encryptionSecret();
  if (!key) throw new IndexerStoreError("Indexer credential encryption is not configured.", 503, "settings_encryption_unavailable");
  const encrypted = await encrypt(input.apiKey, key);
  const { client, serverId } = policyConnection();
  await policyResult(() => client.from("novi_indexer_configurations").upsert({ server_id: serverId, id: input.id, definition_id: input.definitionId, name: input.name, protocol: input.protocol, base_url: input.baseUrl, encrypted_api_key: encrypted, enabled: input.enabled, priority: input.priority, categories: input.categories, allow_private_address: input.allowPrivateAddress, updated_at: new Date().toISOString() }, { onConflict: "server_id,id" }));
}

export async function deleteIndexerConfiguration(id: string) {
  assertSettingsStorage();
  const { client, serverId } = policyConnection();
  await policyResult(() => client.from("novi_indexer_configurations").delete().eq("server_id", serverId).eq("id", id));
}

export async function setIndexerEnabled(id: string, enabled: boolean) {
  assertSettingsStorage();
  const changed = await policyRpc<boolean>("novi_set_indexer_enabled", { p_id: id, p_enabled: enabled });
  if (!changed) throw new IndexerStoreError("Indexer configuration was not found.", 404, "indexer_not_found");
}

export class IndexerStoreError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(message: string, status: number, code: string) { super(message); this.status = status; this.code = code; this.name = "IndexerStoreError"; }
}

function assertSettingsStorage() {
  if (!serverStoreConfigured()) throw new IndexerStoreError("Persistent settings storage is unavailable.", 503, "settings_storage_unavailable");
}
function encryptionSecret() { return process.env.NOVI_CONFIG_ENCRYPTION_KEY?.trim() || null; }
function validate(input: IndexerConfigurationInput) {
  if (!/^[a-z][a-z0-9-]{1,63}$/.test(input.id)) throw new IndexerStoreError("Indexer ID is invalid.", 400, "invalid_indexer_id");
  if (!input.name.trim() || input.name.length > 80) throw new IndexerStoreError("Indexer name is invalid.", 400, "invalid_indexer_name");
  if (input.protocol !== "torznab" && input.protocol !== "newznab") throw new IndexerStoreError("Only Torznab and Newznab endpoints can be connected.", 400, "invalid_indexer_protocol");
  if (!input.apiKey.trim() || input.apiKey.length > 512) throw new IndexerStoreError("An API key is required.", 400, "invalid_indexer_key");
  if (!Number.isInteger(input.priority) || input.priority < 1 || input.priority > 100) throw new IndexerStoreError("Priority must be between 1 and 100.", 400, "invalid_indexer_priority");
  try { safeStoredEndpoint(input.baseUrl, input.allowPrivateAddress); } catch (error) { throw new IndexerStoreError(error instanceof Error ? error.message : "Indexer URL is invalid.", 400, "invalid_indexer_url"); }
}

async function fromRow(row: StoredRow, secret: string): Promise<IndexerConfiguration> {
  safeStoredEndpoint(row.base_url, row.allow_private_address === 1, true);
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
function safeStoredEndpoint(value: string, allowPrivateAddress: boolean, stored = false) {
  const url = stored ? assertStoredIndexerUrl(value, allowPrivateAddress) : assertSafeIndexerUrl(value, allowPrivateAddress);
  for (const name of url.searchParams.keys()) {
    if (/^(?:api[-_]?key|key|token|access[-_]?token|password|pass|secret|auth|authorization)$/i.test(name)) throw new Error("Credentials must be provided in the API key field, not the indexer URL.");
  }
  if (url.hash) throw new Error("Indexer URLs must not include fragments.");
  return url;
}
