import { getRuntimeBindings } from "../runtime";
import { TorBoxClient } from "./client";

const BLOCK_SIZE = 4 * 1024 * 1024;
const SOURCE_TTL_MS = 2.5 * 60 * 60 * 1000;
const CHUNK_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_UPSTREAM_CONNECTIONS_PER_ASSET = 2;

interface SourceRecord { url: URL; mediaType: string | null; size: number | null; expiresAt: number; }
interface StreamChunk { bytes: Uint8Array; start: number; end: number; total: number; mediaType: string; cache: "hit" | "miss" | "shared"; }
interface Gate { active: number; waiting: Array<() => void>; }

const sources = new Map<string, SourceRecord>();
const sourceInflight = new Map<string, Promise<SourceRecord>>();
const inflight = new Map<string, Promise<StreamChunk>>();
const gates = new Map<string, Gate>();

export class TorBoxStreamGatewayError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly retryAfter?: string | null) { super(message); this.name = "TorBoxStreamGatewayError"; }
}

export async function serveTorBoxStream(request: Request, torrentId: number, fileId: number) {
  const media = getRuntimeBindings().MEDIA;
  if (!media) return directStream(request, torrentId, fileId);
  const assetKey = `${torrentId}:${fileId}`;
  const source = await streamSource(assetKey, torrentId, fileId, true);
  const range = parseRange(request.headers.get("range"), source.size);
  if (range === false) return new Response(null, { status: 416, headers: source.size ? { "content-range": `bytes */${source.size}` } : {} });

  if (!range) {
    if (!source.size) return directStream(request, torrentId, fileId);
    let offset = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (offset >= source.size!) { controller.close(); return; }
        try {
          const chunk = await loadChunk(media, assetKey, source, offset);
          controller.enqueue(chunk.bytes);
          offset = chunk.end + 1;
        } catch (error) { controller.error(error); }
      },
    });
    return new Response(body, { headers: streamHeaders(source.mediaType, source.size, null, "stream") });
  }

  const blockStart = Math.floor(range.start / BLOCK_SIZE) * BLOCK_SIZE;
  const chunk = await loadChunk(media, assetKey, source, blockStart);
  const responseEnd = Math.min(range.end ?? chunk.end, chunk.end);
  const relativeStart = range.start - chunk.start;
  const bytes = chunk.bytes.subarray(relativeStart, relativeStart + responseEnd - range.start + 1);
  const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Response(body, { status: 206, headers: streamHeaders(chunk.mediaType, bytes.byteLength, { start: range.start, end: responseEnd, total: chunk.total }, chunk.cache) });
}

async function directStream(request: Request, torrentId: number, fileId: number) {
  const source = await new TorBoxClient().getStreamSource(torrentId, fileId);
  const upstream = await fetchUpstream(source.url, request.headers.get("range"));
  const contentType = preferredContentType(upstream.headers.get("content-type"), source.mediaType);
  const headers = new Headers({ "cache-control": "private, no-store", "accept-ranges": upstream.headers.get("accept-ranges") || "bytes", "content-type": contentType, "x-content-type-options": "nosniff", "x-novi-stream-cache": "bypass" });
  for (const name of ["content-length", "content-range", "etag", "last-modified"]) { const value = upstream.headers.get(name); if (value) headers.set(name, value); }
  return new Response(upstream.body, { status: upstream.status, headers });
}

async function loadChunk(media: R2Bucket, assetKey: string, source: SourceRecord, blockStart: number): Promise<StreamChunk> {
  const storageKey = `stream-cache/v1/${assetKey.replace(":", "/")}/${blockStart}`;
  const cached = await media.get(storageKey);
  if (cached) {
    const expiresAt = Number(cached.customMetadata?.expiresAt || 0);
    if (expiresAt > Date.now()) return cachedChunk(cached, blockStart, source);
    await media.delete(storageKey);
  }
  const inflightKey = `${assetKey}:${blockStart}`;
  const existing = inflight.get(inflightKey);
  if (existing) return { ...(await existing), cache: "shared" };
  const work = withAssetSlot(assetKey, async () => {
    const secondCheck = await media.get(storageKey);
    if (secondCheck && Number(secondCheck.customMetadata?.expiresAt || 0) > Date.now()) return cachedChunk(secondCheck, blockStart, source);
    const requestedEnd = source.size ? Math.min(source.size - 1, blockStart + BLOCK_SIZE - 1) : blockStart + BLOCK_SIZE - 1;
    const upstream = await fetchUpstream(source.url, `bytes=${blockStart}-${requestedEnd}`);
    if (upstream.status !== 206) throw new TorBoxStreamGatewayError("TorBox did not honor Novi's bounded range request.", 502, "torbox_range_unavailable");
    const buffer = await upstream.arrayBuffer();
    if (!buffer.byteLength || buffer.byteLength > BLOCK_SIZE) throw new TorBoxStreamGatewayError("TorBox returned an invalid media segment.", 502, "torbox_invalid_segment");
    const parsed = parseContentRange(upstream.headers.get("content-range"));
    const total = parsed?.total ?? source.size;
    if (!total) throw new TorBoxStreamGatewayError("TorBox did not report the media size.", 502, "torbox_size_unavailable");
    const start = parsed?.start ?? blockStart;
    const end = start + buffer.byteLength - 1;
    const mediaType = preferredContentType(upstream.headers.get("content-type"), source.mediaType);
    await media.put(storageKey, buffer, { httpMetadata: { contentType: mediaType }, customMetadata: { start: String(start), end: String(end), total: String(total), mediaType, expiresAt: String(Date.now() + CHUNK_TTL_MS) } });
    return { bytes: new Uint8Array(buffer), start, end, total, mediaType, cache: "miss" as const };
  });
  inflight.set(inflightKey, work);
  try { return await work; } finally { inflight.delete(inflightKey); }
}

async function cachedChunk(object: R2ObjectBody, fallbackStart: number, source: SourceRecord): Promise<StreamChunk> {
  const bytes = new Uint8Array(await object.arrayBuffer());
  const start = Number(object.customMetadata?.start ?? fallbackStart);
  const end = Number(object.customMetadata?.end ?? start + bytes.byteLength - 1);
  const total = Number(object.customMetadata?.total ?? source.size);
  return { bytes, start, end, total, mediaType: object.customMetadata?.mediaType || source.mediaType || "application/octet-stream", cache: "hit" };
}

async function streamSource(assetKey: string, torrentId: number, fileId: number, cache: boolean): Promise<SourceRecord> {
  const current = cache ? sources.get(assetKey) : undefined;
  if (current && current.expiresAt > Date.now()) return current;
  if (!cache) { const source = await new TorBoxClient().getStreamSource(torrentId, fileId); return { ...source, expiresAt: Date.now() + SOURCE_TTL_MS }; }
  const pending = sourceInflight.get(assetKey);
  if (pending) return pending;
  const work = new TorBoxClient().getStreamSource(torrentId, fileId).then((source) => {
    const record = { ...source, expiresAt: Date.now() + SOURCE_TTL_MS };
    sources.set(assetKey, record);
    return record;
  });
  sourceInflight.set(assetKey, work);
  try { return await work; } finally { sourceInflight.delete(assetKey); }
}

async function fetchUpstream(url: URL, range: string | null) {
  const upstream = await fetch(url, { headers: { ...(range ? { range } : {}), "user-agent": "Novi/0.11" }, redirect: "manual" });
  if (upstream.status >= 300 && upstream.status < 400) throw new TorBoxStreamGatewayError("TorBox returned an unexpected stream redirect.", 502, "torbox_stream_redirect_blocked");
  if (upstream.status === 429) throw new TorBoxStreamGatewayError("TorBox is temporarily limiting playback. Wait a moment, then retry.", 503, "torbox_stream_rate_limited", upstream.headers.get("retry-after"));
  if (!upstream.ok && upstream.status !== 206) throw new TorBoxStreamGatewayError("The TorBox stream is currently unavailable.", 502, "torbox_stream_unavailable");
  return upstream;
}

async function withAssetSlot<T>(assetKey: string, operation: () => Promise<T>) {
  const gate = gates.get(assetKey) ?? { active: 0, waiting: [] };
  gates.set(assetKey, gate);
  if (gate.active >= MAX_UPSTREAM_CONNECTIONS_PER_ASSET) await new Promise<void>((resolve) => gate.waiting.push(resolve));
  gate.active += 1;
  try { return await operation(); }
  finally {
    gate.active -= 1;
    gate.waiting.shift()?.();
    if (!gate.active && !gate.waiting.length) gates.delete(assetKey);
  }
}

function parseRange(value: string | null, size: number | null): { start: number; end: number | null } | null | false {
  if (!value) return null;
  const match = /^bytes=(\d+)-(\d*)$/.exec(value.trim());
  if (!match) return false;
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : null;
  if (!Number.isSafeInteger(start) || start < 0 || (end !== null && (!Number.isSafeInteger(end) || end < start)) || (size !== null && start >= size)) return false;
  return { start, end: size !== null && end !== null ? Math.min(end, size - 1) : end };
}
function parseContentRange(value: string | null) { const match = value?.match(/^bytes (\d+)-(\d+)\/(\d+)$/); return match ? { start: Number(match[1]), end: Number(match[2]), total: Number(match[3]) } : null; }
function preferredContentType(upstream: string | null, known: string | null) { return !upstream || upstream === "application/octet-stream" ? known || upstream || "application/octet-stream" : upstream; }
function streamHeaders(mediaType: string | null, length: number, range: { start: number; end: number; total: number } | null, cache: string) { return { "accept-ranges": "bytes", "cache-control": "private, no-store", "content-length": String(length), "content-type": mediaType || "application/octet-stream", ...(range ? { "content-range": `bytes ${range.start}-${range.end}/${range.total}` } : {}), "x-content-type-options": "nosniff", "x-novi-stream-cache": cache }; }
