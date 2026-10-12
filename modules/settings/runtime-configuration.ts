import { ensureNoviSchema } from "../persistence.ts";
import { getRuntimeBindings } from "../runtime.ts";

export type RuntimeSettingGroup = "Metadata" | "Acquisition" | "Subtitles" | "Accounts" | "Invitations";

export interface RuntimeSettingDefinition {
  key: string;
  label: string;
  group: RuntimeSettingGroup;
  description: string;
  secret: boolean;
  placeholder?: string;
}

export interface SanitizedRuntimeSetting extends RuntimeSettingDefinition {
  value: string;
  configured: boolean;
  source: "settings" | "environment" | "default";
}

export const runtimeSettingDefinitions: readonly RuntimeSettingDefinition[] = [
  { key: "TVDB_API_KEY", label: "TheTVDB API key", group: "Metadata", description: "Catalog discovery, details, artwork, seasons, and episodes.", secret: true },
  { key: "TVDB_SUBSCRIBER_PIN", label: "TheTVDB subscriber PIN", group: "Metadata", description: "Only required by subscriber-supported TheTVDB project keys.", secret: true },
  { key: "TMDB_READ_ACCESS_TOKEN", label: "TMDB read access token", group: "Metadata", description: "Optional movie recommendations. Uses the API Read Access Token from TMDB; TheTVDB supplies collections and related genre picks without it.", secret: true },
  { key: "OPENLIBRARY_CONTACT_EMAIL", label: "Open Library contact email", group: "Metadata", description: "Identifies this server's polite, cached audiobook metadata traffic.", secret: false, placeholder: "owner@example.com" },
  { key: "TORBOX_API_KEY", label: "TorBox API key", group: "Acquisition", description: "Submits selected releases and provides private streaming/download access.", secret: true },
  { key: "SUBDL_API_KEY", label: "SubDL API key", group: "Subtitles", description: "Preferred external English subtitle provider.", secret: true },
  { key: "OPENSUBTITLES_API_KEY", label: "OpenSubtitles API key", group: "Subtitles", description: "Optional secondary subtitle fallback.", secret: true },
  { key: "SUPABASE_URL", label: "Supabase project URL", group: "Accounts", description: "The URL shown in the Supabase project API settings.", secret: false, placeholder: "https://project.supabase.co" },
  { key: "SUPABASE_PUBLISHABLE_KEY", label: "Supabase publishable key", group: "Accounts", description: "Browser-safe key used for sign-in sessions.", secret: false },
  { key: "SUPABASE_SECRET_KEY", label: "Supabase secret key", group: "Accounts", description: "Server-only key used to manage invitations and access.", secret: true },
  { key: "NOVI_OWNER_EMAIL", label: "Owner email", group: "Accounts", description: "This account always retains owner-level server access.", secret: false, placeholder: "owner@example.com" },
  { key: "NOVI_SERVER_ID", label: "Server ID", group: "Accounts", description: "Stable identifier attached to authorized Supabase users.", secret: false, placeholder: "novi-home" },
  { key: "NOVI_PUBLIC_URL", label: "Public server URL", group: "Accounts", description: "Address users open, also used for authentication callbacks.", secret: false, placeholder: "http://192.168.1.20:3000" },
  { key: "NOVI_SERVER_ACCESS_CODE", label: "Server access code", group: "Invitations", description: "One-time code new users enter when joining this server.", secret: true },
  { key: "RESEND_API_KEY", label: "Resend API key", group: "Invitations", description: "Delivers password-setup emails to invited users.", secret: true },
  { key: "RESEND_FROM_EMAIL", label: "Invitation sender", group: "Invitations", description: "Verified sender used for setup email, including display name if desired.", secret: false, placeholder: "Novi <novi@example.com>" },
] as const;

const definitionMap = new Map(runtimeSettingDefinitions.map((definition) => [definition.key, definition]));
const initialEnvironment = new Map(runtimeSettingDefinitions.map(({ key }) => [key, process.env[key]?.trim() || ""]));
const prefix = "runtime.";

declare global {
  var __NOVI_RUNTIME_CONFIGURATION__: { database: object; promise: Promise<void> } | undefined;
}

export class RuntimeConfigurationError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(message: string, status: number, code: string) { super(message); this.name = "RuntimeConfigurationError"; this.status = status; this.code = code; }
}

/** Load encrypted UI settings before request routing/auth reads process.env. */
export async function hydrateRuntimeConfiguration() {
  const database = getRuntimeBindings().DB;
  const secret = encryptionSecret();
  if (!database || !secret) return;
  if (globalThis.__NOVI_RUNTIME_CONFIGURATION__?.database === database) return globalThis.__NOVI_RUNTIME_CONFIGURATION__.promise;
  const promise = (async () => {
    await ensureNoviSchema(database);
    const result = await database.prepare("SELECT key, value FROM server_settings WHERE key LIKE 'runtime.%'").all<{ key: string; value: string }>();
    for (const row of result.results ?? []) {
      const key = row.key.slice(prefix.length);
      if (!definitionMap.has(key)) continue;
      try { process.env[key] = await decrypt(row.value, secret); } catch { /* Ignore unreadable settings and retain the environment fallback. */ }
    }
  })();
  globalThis.__NOVI_RUNTIME_CONFIGURATION__ = { database: database as object, promise };
  try { await promise; } catch (error) { globalThis.__NOVI_RUNTIME_CONFIGURATION__ = undefined; throw error; }
}

export async function listRuntimeConfiguration(): Promise<SanitizedRuntimeSetting[]> {
  await hydrateRuntimeConfiguration();
  const database = getRuntimeBindings().DB;
  const stored = new Set<string>();
  if (database) {
    await ensureNoviSchema(database);
    const result = await database.prepare("SELECT key FROM server_settings WHERE key LIKE 'runtime.%'").all<{ key: string }>();
    for (const row of result.results ?? []) stored.add(row.key.slice(prefix.length));
  }
  return runtimeSettingDefinitions.map((definition) => {
    const raw = process.env[definition.key]?.trim() || "";
    return { ...definition, value: definition.secret ? "" : raw, configured: Boolean(raw), source: stored.has(definition.key) ? "settings" : raw ? "environment" : "default" };
  });
}

export async function saveRuntimeConfiguration(input: unknown) {
  const database = getRuntimeBindings().DB;
  const secret = encryptionSecret();
  if (!database) throw new RuntimeConfigurationError("Persistent settings storage is unavailable.", 503, "settings_storage_unavailable");
  if (!secret) throw new RuntimeConfigurationError("Set NOVI_CONFIG_ENCRYPTION_KEY once at the machine level before saving credentials.", 503, "settings_encryption_unavailable");
  const body = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const values = body.values && typeof body.values === "object" ? body.values as Record<string, unknown> : {};
  const clear = new Set(Array.isArray(body.clear) ? body.clear.filter((value): value is string => typeof value === "string" && definitionMap.has(value)) : []);
  await ensureNoviSchema(database);
  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  const applied = new Map<string, string>();
  for (const key of clear) statements.push(database.prepare("DELETE FROM server_settings WHERE key = ?").bind(`${prefix}${key}`));
  for (const [key, raw] of Object.entries(values)) {
    const definition = definitionMap.get(key);
    if (!definition || clear.has(key) || typeof raw !== "string") continue;
    const value = raw.trim();
    if (!value && definition.secret) continue; // Empty password fields retain the existing credential.
    validate(definition, value);
    if (!value) { statements.push(database.prepare("DELETE FROM server_settings WHERE key = ?").bind(`${prefix}${key}`)); clear.add(key); continue; }
    statements.push(database.prepare("INSERT INTO server_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(`${prefix}${key}`, await encrypt(value, secret), now));
    applied.set(key, value);
  }
  if (statements.length) await database.batch(statements);
  for (const [key, value] of applied) process.env[key] = value;
  for (const key of clear) {
    const fallback = initialEnvironment.get(key) || "";
    if (fallback) process.env[key] = fallback; else delete process.env[key];
  }
  // The same DB remains hydrated, and process.env now reflects this update.
  globalThis.__NOVI_RUNTIME_CONFIGURATION__ = { database: database as object, promise: Promise.resolve() };
  return listRuntimeConfiguration();
}

function validate(definition: RuntimeSettingDefinition, value: string) {
  if (value.length > 2048) throw new RuntimeConfigurationError(`${definition.label} is too long.`, 400, "invalid_setting");
  if (!value) return;
  if (definition.key === "SUPABASE_URL" || definition.key === "NOVI_PUBLIC_URL") {
    try { const url = new URL(value); if (!/^https?:$/.test(url.protocol)) throw new Error(); } catch { throw new RuntimeConfigurationError(`${definition.label} must be an HTTP or HTTPS URL.`, 400, "invalid_setting"); }
  }
  if ((definition.key === "NOVI_OWNER_EMAIL" || definition.key === "OPENLIBRARY_CONTACT_EMAIL") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new RuntimeConfigurationError(`${definition.label} must be a valid email address.`, 400, "invalid_setting");
  if (definition.key === "NOVI_SERVER_ID" && !/^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/.test(value)) throw new RuntimeConfigurationError("Server ID must contain 2–80 letters, numbers, dots, underscores, or hyphens.", 400, "invalid_setting");
  if (definition.key === "NOVI_SERVER_ACCESS_CODE" && value.length < 10) throw new RuntimeConfigurationError("Server access code must be at least 10 characters.", 400, "invalid_setting");
}

function encryptionSecret() { return process.env.NOVI_CONFIG_ENCRYPTION_KEY?.trim() || null; }
async function cryptoKey(secret: string) { return crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]); }
async function encrypt(value: string, secret: string) { const iv = crypto.getRandomValues(new Uint8Array(12)); const bytes = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await cryptoKey(secret), new TextEncoder().encode(value))); return `${base64(iv)}.${base64(bytes)}`; }
async function decrypt(value: string, secret: string) { const [rawIv, rawBytes] = value.split("."); if (!rawIv || !rawBytes) throw new Error("Invalid encrypted setting"); const bytes = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unbase64(rawIv) }, await cryptoKey(secret), unbase64(rawBytes)); return new TextDecoder().decode(bytes); }
function base64(value: Uint8Array) { let binary = ""; for (const byte of value) binary += String.fromCharCode(byte); return btoa(binary); }
function unbase64(value: string) { return Uint8Array.from(atob(value), (character) => character.charCodeAt(0)); }
