import { requireLocalCapability } from "../deployment/capabilities.ts";
import { TorBoxClient } from "./client";

const SOURCE_TTL_MS = 2.5 * 60 * 60 * 1000;
const DEFAULT_COOLDOWN_MS = 60 * 1000;
const MAX_COOLDOWN_MS = 10 * 60 * 1000;
const MAX_CONNECTIONS_PER_FILE = 3;
const STREAM_CONNECT_TIMEOUT_MS = 30 * 1000;

interface SourceRecord { url: URL; mediaType: string | null; size: number | null; releaseName: string | null; fileName: string | null; expiresAt: number; }
interface Gate { active: number; waiting: Array<() => void>; }

const sources = new Map<string, SourceRecord>();
const sourceRequests = new Map<string, Promise<SourceRecord>>();
const gates = new Map<string, Gate>();
const cooldowns = new Map<string, number>();
let providerCooldownUntil = 0;

export class TorBoxStreamGuardError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly retryAfter?: number) { super(message); this.name = "TorBoxStreamGuardError"; }
}

export async function openGuardedTorBoxStream(torrentId: number, fileId: number, range: string | null) {
  requireLocalCapability();
  const key = `${torrentId}:${fileId}`;
  if (providerCooldownUntil > Date.now()) throw rateLimited(providerCooldownUntil - Date.now());
  if (providerCooldownUntil) providerCooldownUntil = 0;
  const blockedUntil = cooldowns.get(key) ?? 0;
  if (blockedUntil > Date.now()) throw rateLimited(blockedUntil - Date.now());
  if (blockedUntil) cooldowns.delete(key);

  const release = await acquire(key);
  try {
    const source = await getGuardedTorBoxSource(torrentId, fileId);
    const upstream = await fetch(source.url, { headers: { ...(range ? { range } : {}), "user-agent": "Novi/0.11" }, redirect: "manual", signal: AbortSignal.timeout(STREAM_CONNECT_TIMEOUT_MS) });
    if (upstream.status === 429) {
      const cooldown = retryDelay(upstream.headers.get("retry-after"));
      cooldowns.set(key, Date.now() + cooldown);
      providerCooldownUntil = Math.max(providerCooldownUntil, Date.now() + cooldown);
      sources.delete(key);
      await upstream.body?.cancel();
      release();
      throw rateLimited(cooldown);
    }
    if (upstream.status >= 300 && upstream.status < 400) {
      await upstream.body?.cancel();
      release();
      throw new TorBoxStreamGuardError("TorBox returned an unexpected stream redirect.", 502, "torbox_stream_redirect_blocked");
    }
    if (!upstream.ok && upstream.status !== 206) {
      await upstream.body?.cancel();
      release();
      throw new TorBoxStreamGuardError("The TorBox stream is currently unavailable.", 502, "torbox_stream_unavailable");
    }
    release();
    return { upstream, source };
  } catch (error) {
    release();
    throw error;
  }
}

export async function getGuardedTorBoxSource(torrentId: number, fileId: number, options: { refresh?: boolean } = {}) {
  const key = `${torrentId}:${fileId}`;
  if (providerCooldownUntil > Date.now()) throw rateLimited(providerCooldownUntil - Date.now());
  const blockedUntil = cooldowns.get(key) ?? 0;
  if (blockedUntil > Date.now()) throw rateLimited(blockedUntil - Date.now());
  // Share in-flight issuance, including concurrent renewals, but never reuse a
  // completed cached URL when the player explicitly asks for renewal.
  if (options.refresh) sources.delete(key);
  return getSource(key, torrentId, fileId);
}

async function getSource(key: string, torrentId: number, fileId: number) {
  const cached = sources.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached;
  const pending = sourceRequests.get(key);
  if (pending) return pending;
  const request = new TorBoxClient().getStreamSource(torrentId, fileId).then((source) => {
    const record = { ...source, expiresAt: Date.now() + SOURCE_TTL_MS };
    sources.set(key, record);
    return record;
  });
  sourceRequests.set(key, request);
  try { return await request; } finally { sourceRequests.delete(key); }
}

async function acquire(key: string) {
  const gate = gates.get(key) ?? { active: 0, waiting: [] };
  gates.set(key, gate);
  if (gate.active >= MAX_CONNECTIONS_PER_FILE) await new Promise<void>((resolve) => gate.waiting.push(resolve));
  gate.active += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    gate.active -= 1;
    gate.waiting.shift()?.();
    if (!gate.active && !gate.waiting.length) gates.delete(key);
  };
}

function retryDelay(value: string | null) {
  if (!value) return DEFAULT_COOLDOWN_MS;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(MAX_COOLDOWN_MS, Math.max(DEFAULT_COOLDOWN_MS, seconds * 1000));
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.min(MAX_COOLDOWN_MS, Math.max(DEFAULT_COOLDOWN_MS, date - Date.now())) : DEFAULT_COOLDOWN_MS;
}
function rateLimited(milliseconds: number) { return new TorBoxStreamGuardError("TorBox temporarily limited this stream. Novi has paused upstream requests to protect the connection; retry shortly.", 503, "torbox_stream_rate_limited", Math.max(1, Math.ceil(milliseconds / 1000))); }
