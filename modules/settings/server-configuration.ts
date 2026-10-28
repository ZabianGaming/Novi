import { maintenanceFetchOptions } from "../tasks/cloud-context.ts";
import { createClient } from "@supabase/supabase-js";
import { ensureNoviSchema } from "../persistence.ts";

export interface ConfigurationRecord { key: string; value: string; updated_at: string }
export const BOOTSTRAP_SETTINGS = new Set(["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID", "NOVI_OWNER_EMAIL"]);
const preferenceKeys = new Set(["library_layout", "library_staging_path", "library_keep_default", "library_concurrency", "playback.architecture.settings", "torbox.playback.directStreamingEnabled", "network.connections.v1"]);

export class ConfigurationStorageError extends Error {
  readonly status = 503;
  readonly code = "settings_storage_unavailable";
}

export function cloudConfigurationEnabled() {
  const mode = process.env.NOVI_CONFIGURATION_STORE || "local";
  if (mode !== "local" && mode !== "supabase") throw new ConfigurationStorageError("NOVI_CONFIGURATION_STORE must be local or supabase.");
  return mode === "supabase";
}

export function migratableConfigurationKey(key: string) {
  return preferenceKeys.has(key) || (/^runtime\.[A-Z_]+$/.test(key) && !BOOTSTRAP_SETTINGS.has(key.slice(8)));
}

// These deployment values are never loaded from cloud configuration. This
// avoids a database credential depending on a read from that same database.
export function cloudConfigurationConnection() {
  const url = process.env.SUPABASE_URL?.trim();
  const secret = (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)?.trim();
  const serverId = process.env.NOVI_SERVER_ID?.trim();
  if (!url || !secret || !serverId || !/^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/.test(serverId)) throw new ConfigurationStorageError("Cloud settings require deployment SUPABASE_URL, SUPABASE_SECRET_KEY and a stable NOVI_SERVER_ID.");
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new ConfigurationStorageError("Cloud settings require a valid Supabase URL."); }
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname))) throw new ConfigurationStorageError("Cloud settings require an HTTPS Supabase URL.");
  return { url: parsed.origin, secret, serverId };
}

function cloud() {
  const connection = cloudConfigurationConnection();
  return { ...connection, client: createClient(connection.url, connection.secret, { ...maintenanceFetchOptions(connection.serverId), auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }) };
}

/** No local fallback in cloud mode: outages must never create divergent copies. */
export async function readServerConfiguration(database?: D1Database | null, keys?: readonly string[]): Promise<ConfigurationRecord[]> {
  if (cloudConfigurationEnabled()) {
    const { client, serverId } = cloud();
    try {
      let query = client.from("novi_server_configuration").select("key,value,updated_at").eq("server_id", serverId);
      if (keys) { if (!keys.length) return []; query = query.in("key", [...keys]); }
      const { data, error } = await query.limit(1000);
      if (error) throw error;
      return (data || []).filter((row) => migratableConfigurationKey(row.key));
    } catch { throw new ConfigurationStorageError("Supabase settings are unavailable. Apply the server configuration migration and check deployment credentials."); }
  }
  if (!database) return [];
  await ensureNoviSchema(database);
  if (keys && !keys.length) return [];
  return (await database.prepare(`SELECT key, value, updated_at FROM server_settings${keys ? ` WHERE key IN (${keys.map(() => "?").join(",")})` : ""}`).bind(...(keys || [])).all<ConfigurationRecord>()).results;
}

export async function writeServerConfiguration(database: D1Database | null | undefined, values: Record<string, string>, removed: string[] = []) {
  if (cloudConfigurationEnabled()) {
    if ([...Object.keys(values), ...removed].some((key) => !migratableConfigurationKey(key))) throw new ConfigurationStorageError("Bootstrap and machine settings must be changed in the deployment environment.");
    const { client, serverId } = cloud();
    try {
      const { error } = await client.rpc("novi_write_server_configuration", { p_server_id: serverId, p_values: values, p_removed_keys: removed });
      if (error) throw error;
    } catch { throw new ConfigurationStorageError("Supabase settings could not be saved. No local copy was changed."); }
    return;
  }
  if (!database) throw new ConfigurationStorageError("Persistent settings storage is unavailable.");
  await ensureNoviSchema(database);
  const stamp = new Date().toISOString();
  const statements = Object.entries(values).map(([key, value]) => database.prepare("INSERT INTO server_settings (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(key, value, stamp));
  statements.push(...removed.map((key) => database.prepare("DELETE FROM server_settings WHERE key = ?").bind(key)));
  if (statements.length) await database.batch(statements);
}
