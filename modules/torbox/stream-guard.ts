import { getTorBoxConfiguration } from "./config.ts";
import { TORBOX_SOURCE_TTL_MS } from "./link-lifetime.ts";
import { TorBoxClient, type TorBoxSourceKind, type TorBoxStreamAudio } from "./client.ts";

interface SourceRecord { url: URL; mediaType: string | null; size: number | null; releaseName: string | null; fileName: string | null; expiresAt: number; providerOutput?: { videoCodec: "h264"; audioCodec: "aac"; inputVideoCodec: string | null; width: number; height: number }; /** The audio track chosen instead of the file's default. */ audioIndex?: number; englishAudioMissing?: boolean; }

const sources = new Map<string, SourceRecord>();
const sourceRequests = new Map<string, Promise<SourceRecord>>();

export class TorBoxStreamGuardError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfter?: number;
  constructor(message: string, status: number, code: string, retryAfter?: number) { super(message); this.name = "TorBoxStreamGuardError"; this.status = status; this.code = code; this.retryAfter = retryAfter; }
}

export async function getGuardedTorBoxSource(torrentId: number, fileId: number, options: { refresh?: boolean; consumer?: string; providerStreaming?: boolean; verifyProviderOutput?: boolean; kind?: TorBoxSourceKind; audio?: TorBoxStreamAudio } = {}) {
  const kind = options.kind ?? "torrent";
  const client = new TorBoxClient();
  const account = await accountKey();
  const key = `${account}:${options.consumer ?? "server"}:${kind === "web" ? "web:" : ""}${torrentId}:${fileId}${options.providerStreaming ? ":hls" : ""}${options.verifyProviderOutput ? ":verified" : ""}${options.audio !== undefined ? `:audio-${options.audio}` : ""}`;
  // Share in-flight issuance, including concurrent renewals, but never reuse a
  // completed cached URL when the player explicitly asks for renewal.
  if (options.refresh) sources.delete(key);
  return getSource(key, torrentId, fileId, client, options.providerStreaming, options.verifyProviderOutput, kind, options.audio);
}

async function getSource(key: string, torrentId: number, fileId: number, client: TorBoxClient, providerStreaming = false, verifyOutput = false, kind: TorBoxSourceKind = "torrent", audio?: TorBoxStreamAudio): Promise<SourceRecord> {
  const now = Date.now();
  for (const [id, source] of sources) if (source.expiresAt <= now) sources.delete(id);
  const cached = sources.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached;
  const pending = sourceRequests.get(key);
  if (pending) return pending;
  if (sourceRequests.size >= 64) throw new TorBoxStreamGuardError("Playback link preparation is busy. Try again shortly.", 503, "torbox_link_busy", 5);
  const request = (providerStreaming ? client.getProviderStreamSource(torrentId, fileId, verifyOutput, kind, audio) : client.getStreamSource(torrentId, fileId, kind)).then((source) => {
    const record = { ...source, expiresAt: Date.now() + (providerStreaming ? 15 * 60_000 : TORBOX_SOURCE_TTL_MS) };
    if (sources.size >= 256 && !sources.has(key)) sources.delete(sources.keys().next().value!);
    sources.set(key, record);
    return record;
  });
  sourceRequests.set(key, request);
  try { return await request; } finally { sourceRequests.delete(key); }
}

async function accountKey() {
  const { apiKey } = getTorBoxConfiguration();
  if (!apiKey) throw new TorBoxStreamGuardError("TorBox is not configured.", 503, "torbox_not_configured");
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([process.env.SUPABASE_URL, process.env.NOVI_SERVER_ID, apiKey])));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}
