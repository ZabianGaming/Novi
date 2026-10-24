import { deploymentMode } from "../deployment/profile.ts";
import { requireLocalCapability } from "../deployment/capabilities.ts";
import { ensureNoviSchema } from "../persistence.ts";
import { wakeBackgroundWork } from "../tasks/wake.ts";
import { cloudConfigurationEnabled, readServerConfiguration, writeServerConfiguration } from "../settings/server-configuration.ts";

export interface ConnectionSettings {
  serverId: string;
  serverName: string;
  publicUrl: string | null;
  lanUrls: string[];
  trustedProxyCidrs: string[];
  lanNetworks: string[];
  discoveryEnabled: boolean;
  requireHttps: boolean;
  revision: number;
}

const SETTINGS_KEY = "network.connections.v1";
const SERVER_ID_KEY = "network.server-id";

export async function loadConnectionSettings(database?: D1Database) {
  const cloud = deploymentMode() === "cloud";
  let stored: Partial<ConnectionSettings> = {};
  if (database || cloudConfigurationEnabled()) {
    const [row] = await readServerConfiguration(database, [SETTINGS_KEY]);
    try { stored = row ? JSON.parse(row.value) as Partial<ConnectionSettings> : {}; } catch { stored = {}; }
  }
  const serverId = cloudConfigurationEnabled() ? configuredServerId() : database ? await ensureServerId(database) : configuredServerId();
  return normalizeConnectionSettings({
    serverId,
    serverName: stored.serverName ?? process.env.NOVI_SERVER_NAME ?? "Novi",
    publicUrl: stored.publicUrl ?? process.env.NOVI_PUBLIC_URL ?? null,
    lanUrls: cloud ? [] : stored.lanUrls ?? split(process.env.NOVI_LAN_URLS),
    trustedProxyCidrs: stored.trustedProxyCidrs ?? split(process.env.NOVI_TRUSTED_PROXY_CIDRS),
    lanNetworks: cloud ? [] : stored.lanNetworks ?? split(process.env.NOVI_LAN_NETWORKS),
    discoveryEnabled: !cloud && (stored.discoveryEnabled ?? process.env.NOVI_LAN_DISCOVERY_ENABLED !== "0"),
    requireHttps: stored.requireHttps ?? process.env.NOVI_REQUIRE_HTTPS === "1",
    revision: stored.revision ?? 1,
  });
}

export async function saveConnectionSettings(database: D1Database | undefined, input: unknown) {
  requireLocalCapability();
  const current = await loadConnectionSettings(database);
  const candidate = input && typeof input === "object" ? input as Partial<ConnectionSettings> : {};
  const settings = normalizeConnectionSettings({ ...current, ...candidate, serverId: current.serverId, revision: current.revision + 1 });
  await writeServerConfiguration(database, { [SETTINGS_KEY]: JSON.stringify(settings) });
  wakeBackgroundWork();
  return settings;
}

export function normalizeConnectionSettings(input: Partial<ConnectionSettings>): ConnectionSettings {
  const requireHttps = input.requireHttps === true;
  const publicUrl = input.publicUrl ? normalizeOrigin(input.publicUrl, requireHttps, false) : null;
  const lanUrls = unique((input.lanUrls ?? []).map((value) => normalizeOrigin(value, requireHttps, true))).filter((value) => value !== publicUrl);
  return {
    serverId: normalizeServerId(input.serverId ?? configuredServerId()),
    serverName: String(input.serverName || "Novi").trim().slice(0, 80) || "Novi",
    publicUrl,
    lanUrls,
    trustedProxyCidrs: unique((input.trustedProxyCidrs ?? []).map(normalizeCidr)),
    lanNetworks: unique((input.lanNetworks ?? []).map(normalizeCidr)),
    discoveryEnabled: input.discoveryEnabled === true,
    requireHttps,
    revision: Math.max(1, Math.floor(Number(input.revision) || 1)),
  };
}

export function currentOriginKind(requestUrl: string, settings: ConnectionSettings) {
  const origin = new URL(requestUrl).origin.toLowerCase();
  if (settings.lanUrls.some((value) => value.toLowerCase() === origin)) return "lan" as const;
  if (settings.publicUrl?.toLowerCase() === origin) return "public" as const;
  return "unknown" as const;
}

export function allowedProbeOrigin(origin: string | null, settings: ConnectionSettings) {
  if (!origin) return null;
  let normalized: string;
  try { normalized = new URL(origin).origin; } catch { return null; }
  return [settings.publicUrl, ...settings.lanUrls].includes(normalized) ? normalized : null;
}

export function isAddressInCidrs(address: string | null, cidrs: string[]) {
  if (!address) return false;
  const value = ipv4Number(stripAddressDecorations(address));
  if (value === null) return cidrs.some((cidr) => cidr === address || cidr === `${address}/128`);
  return cidrs.some((cidr) => {
    const [network, bitsText = "32"] = cidr.split("/"); const networkValue = ipv4Number(network); const bits = Number(bitsText);
    if (networkValue === null || !Number.isInteger(bits) || bits < 0 || bits > 32) return false;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (value & mask) === (networkValue & mask);
  });
}

function normalizeOrigin(value: string, requireHttps: boolean, local: boolean) {
  const url = new URL(String(value).trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new TypeError("Connection URLs must be bare HTTP or HTTPS origins without credentials or paths.");
  if (requireHttps && url.protocol !== "https:" && !(local && isLoopback(url.hostname))) throw new TypeError("HTTPS is required for configured connection URLs.");
  return url.origin;
}
function normalizeCidr(value: string) { const normalized = String(value).trim(); if (!/^[0-9a-f:.]+(?:\/\d{1,3})?$/i.test(normalized)) throw new TypeError(`Invalid network CIDR: ${normalized}`); return normalized; }
function normalizeServerId(value: string) { const normalized = String(value).trim(); if (!/^[A-Za-z0-9._:-]{2,128}$/.test(normalized)) throw new TypeError("Server ID is invalid."); return normalized; }
function configuredServerId() { return normalizeServerId(process.env.NOVI_SERVER_ID || "novi-local"); }
async function ensureServerId(database: D1Database) {
  await ensureNoviSchema(database);
  const configured = process.env.NOVI_SERVER_ID?.trim(); if (configured) return normalizeServerId(configured);
  const existing = await database.prepare("SELECT value FROM server_settings WHERE key = ?").bind(SERVER_ID_KEY).first<{ value: string }>(); if (existing) return normalizeServerId(existing.value);
  const value = `server_${crypto.randomUUID().replaceAll("-", "")}`; const stamp = new Date().toISOString();
  await database.prepare("INSERT OR IGNORE INTO server_settings (key,value,updated_at) VALUES (?,?,?)").bind(SERVER_ID_KEY, value, stamp).run();
  return (await database.prepare("SELECT value FROM server_settings WHERE key = ?").bind(SERVER_ID_KEY).first<{ value: string }>())?.value ?? value;
}
function split(value: string | undefined) { return value?.split(",").map((item) => item.trim()).filter(Boolean) ?? []; }
function unique<T>(values: T[]) { return [...new Set(values)]; }
function isLoopback(host: string) { return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1"; }
function stripAddressDecorations(value: string) { const trimmed = value.trim(); if (trimmed.startsWith("::ffff:")) return trimmed.slice(7); return trimmed.replace(/^\[|\]$/g, ""); }
function ipv4Number(value: string) { const parts = value.split("."); if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return null; return parts.reduce((total, part) => ((total << 8) | Number(part)) >>> 0, 0); }
