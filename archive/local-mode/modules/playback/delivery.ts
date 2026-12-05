import { requireLocalCapability } from "../deployment/capabilities.ts";
import { LocalLibraryClient } from "../library/client.ts";
import { getRuntimeBindings } from "../runtime.ts";
import { openGuardedTorBoxStream } from "../torbox/stream-guard.ts";
import { D1PlaybackSessionRepository } from "./session-repository.ts";
import { verifyPlaybackToken } from "./tokens.ts";
import { parseSingleByteRange } from "./range.ts";
import { sourceRecord } from "../media-sources/cloud-store.ts";

export async function authorizedDelivery(database: D1Database, request: Request, sessionId: string) {
  const token = new URL(request.url).searchParams.get("token") || request.headers.get("x-novi-playback-token") || "";
  const payload = await verifyPlaybackToken(token, sessionId); if (!payload) return null;
  const session = await new D1PlaybackSessionRepository(database).get(sessionId, payload.userId); if (!session || session.tokenRevision !== payload.revision || (payload.deviceId !== null && payload.deviceId !== session.deviceId) || ["stopped", "completed", "failed", "expired"].includes(session.state)) return null;
  const row = await sourceRecord(database, session.sourceId, true);
  const source = row ? { provider: row.provider, providerKey: row.provider_key, displayName: row.display_name } : null;
  return source ? { payload, session, source } : null;
}

export async function directResponse(database: D1Database, request: Request, source: { provider: string; providerKey: string }) { requireLocalCapability();
  if (source.provider === "local") {
    const asset = await database.prepare("SELECT asset_id AS assetId FROM media_files WHERE id = ? OR asset_id = ? LIMIT 1").bind(source.providerKey, source.providerKey).first<{ assetId: string }>();
    const audiobook = asset ? null : await database.prepare("SELECT id AS assetId FROM audiobook_assets WHERE id = ? AND state = 'stored'").bind(source.providerKey).first<{ assetId: string }>();
    const resolved = asset ?? audiobook; if (!resolved) throw new Error("Local source mapping is unavailable.");
    return proxy(await new LocalLibraryClient().asset(resolved.assetId, request.headers.get("range")), "local-library");
  }
  if (source.provider === "torbox") {
    const match = /^(\d+):(\d+)$/.exec(source.providerKey); if (!match) throw new Error("TorBox source mapping is invalid.");
    const { upstream, source: details } = await openGuardedTorBoxStream(Number(match[1]), Number(match[2]), request.headers.get("range"));
    return proxy(upstream, "torbox", details.mediaType);
  }
  if (source.provider === "r2") {
    const bucket = getRuntimeBindings().MEDIA; if (!bucket) throw new Error("R2 media storage is unavailable.");
    const metadata = await bucket.head(source.providerKey); if (!metadata) throw new Error("R2 object is unavailable.");
    const range = parseSingleByteRange(request.headers.get("range"), metadata.size);
    if (range === "unsatisfiable") return new Response(null, { status: 416, headers: { "cache-control": "private, no-store", "accept-ranges": "bytes", "content-range": `bytes */${metadata.size}`, "x-content-type-options": "nosniff", "x-novi-media-source": "r2" } });
    const object = request.method === "HEAD" ? null : await bucket.get(source.providerKey, range ? { range } : undefined); if (request.method !== "HEAD" && !object) throw new Error("R2 object is unavailable.");
    const headers = new Headers({ "cache-control": "private, no-store", "accept-ranges": "bytes", "x-content-type-options": "nosniff", "x-novi-media-source": "r2" }); metadata.writeHttpMetadata(headers); headers.set("etag", metadata.httpEtag);
    if (range) { headers.set("content-range", `bytes ${range.offset}-${range.offset + range.length - 1}/${metadata.size}`); headers.set("content-length", String(range.length)); }
    else headers.set("content-length", String(metadata.size));
    return new Response(request.method === "HEAD" ? null : object!.body, { status: range ? 206 : 200, headers });
  }
  throw new Error("Unsupported media source provider.");
}

export async function hlsArtifact(database: D1Database, source: { provider: string; providerKey: string }, fileName: string) { requireLocalCapability();
  if (source.provider === "local") { const asset = await database.prepare("SELECT asset_id AS assetId FROM media_files WHERE id = ? OR asset_id = ? LIMIT 1").bind(source.providerKey, source.providerKey).first<{ assetId: string }>(); if (!asset) throw new Error("Local source mapping is unavailable."); return proxy(await new LocalLibraryClient().playback(asset.assetId, fileName), "local-library"); }
  if (source.provider === "torbox") { const match = /^(\d+):(\d+)$/.exec(source.providerKey); if (!match) throw new Error("TorBox source mapping is invalid."); return proxy(await new LocalLibraryClient().remotePlayback(Number(match[1]), Number(match[2]), fileName), "torbox"); }
  throw new Error("This source does not support compatible HLS delivery.");
}

export async function transcodeArtifact(signature: string, fileName: string) { requireLocalCapability(); return proxy(await new LocalLibraryClient().transcodeArtifact(signature, fileName, fileName.endsWith("index.m3u8")?30_000:0), "media-worker"); }

function proxy(upstream: Response, provider: string, fallbackType?: string | null) { const headers = new Headers({ "cache-control": "private, no-store", "accept-ranges": upstream.headers.get("accept-ranges") || "bytes", "content-type": upstream.headers.get("content-type") || fallbackType || "application/octet-stream", "x-content-type-options": "nosniff", "x-novi-media-source": provider }); for (const name of ["content-length", "content-range", "etag", "last-modified"]) { const value = upstream.headers.get(name); if (value) headers.set(name, value); } return new Response(upstream.body, { status: upstream.status, headers }); }
