import { connection, result } from "./collections.ts";

export type ArtworkKind = "poster" | "wallpaper";
export const ARTWORK_KINDS: readonly ArtworkKind[] = ["poster", "wallpaper"];
export const MAX_ARTWORK_BYTES = 1_048_576;

const TABLE = "novi_custom_collection_images";

export class ArtworkInputError extends Error {
  readonly status: 400 | 413 | 415;
  readonly code = "invalid_artwork";
  constructor(message: string, status: 400 | 413 | 415) { super(message); this.name = "ArtworkInputError"; this.status = status; }
}

/** The declared type must match the file's own signature; only JPEG and WebP are kept. */
export function checkImage(contentType: string | null, bytes: Uint8Array): "image/jpeg" | "image/webp" {
  if (bytes.length > MAX_ARTWORK_BYTES) throw new ArtworkInputError("Artwork must be 1 MB or smaller.", 413);
  const type = contentType?.split(";")[0].trim().toLowerCase();
  const jpeg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const webp = bytes.length > 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP";
  if (type === "image/jpeg" && jpeg) return "image/jpeg";
  if (type === "image/webp" && webp) return "image/webp";
  throw new ArtworkInputError("Upload a JPEG or WebP image.", 415);
}
function ascii(bytes: Uint8Array, start: number, end: number) { return String.fromCharCode(...bytes.subarray(start, end)); }

function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}
function fromBase64(value: string) {
  const binary = atob(value); const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** Upload versions per collection (milliseconds), without reading any image data. */
export async function listArtworkVersions(): Promise<Map<string, Partial<Record<ArtworkKind, number>>>> {
  const { client, serverId } = connection();
  const rows = await result(() => client.from(TABLE).select("collection_id,kind,updated_at").eq("server_id", serverId).limit(500)) as Array<{ collection_id: string; kind: ArtworkKind; updated_at: string }>;
  const versions = new Map<string, Partial<Record<ArtworkKind, number>>>();
  for (const row of rows) versions.set(row.collection_id, { ...versions.get(row.collection_id), [row.kind]: Date.parse(row.updated_at) });
  return versions;
}

export async function readArtwork(collectionId: string, kind: ArtworkKind): Promise<{ contentType: string; bytes: Uint8Array; version: number } | null> {
  const { client, serverId } = connection();
  const rows = await result(() => client.from(TABLE).select("content_type,data,updated_at").eq("server_id", serverId).eq("collection_id", collectionId).eq("kind", kind).limit(1)) as Array<{ content_type: string; data: string; updated_at: string }>;
  const row = rows[0];
  return row ? { contentType: row.content_type, bytes: fromBase64(row.data), version: Date.parse(row.updated_at) } : null;
}

/** Returns the new version, or null when the collection is not this server's. */
export async function saveArtwork(collectionId: string, kind: ArtworkKind, contentType: "image/jpeg" | "image/webp", bytes: Uint8Array): Promise<number | null> {
  const { client, serverId } = connection();
  const owned = await result(() => client.from("novi_custom_collections").select("id").eq("server_id", serverId).eq("id", collectionId).limit(1)) as unknown[];
  if (!owned.length) return null;
  const saved = await result(() => client.from(TABLE).upsert({ server_id: serverId, collection_id: collectionId, kind, content_type: contentType, data: toBase64(bytes), updated_at: new Date().toISOString() }, { onConflict: "collection_id,kind" }).select("updated_at")) as Array<{ updated_at: string }>;
  return saved[0] ? Date.parse(saved[0].updated_at) : null;
}

export async function deleteArtwork(collectionId: string, kind: ArtworkKind): Promise<boolean> {
  const { client, serverId } = connection();
  const deleted = await result(() => client.from(TABLE).delete().eq("server_id", serverId).eq("collection_id", collectionId).eq("kind", kind).select("kind")) as unknown[];
  return deleted.length > 0;
}
