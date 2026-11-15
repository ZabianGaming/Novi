import { verifyArtworkSignature } from "@/modules/my-content/artwork-urls";
import { readArtwork } from "@/modules/my-content/artwork";
import { CollectionStorageError } from "@/modules/my-content/collections";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CACHE = "novi-my-content-art-v1";
const missing = () => new Response(null, { status: 404, headers: { "cache-control": "no-store" } });

/** Signed, versioned artwork. No session: the signature is the access check. */
export async function GET(request: Request, context: { params: Promise<{ collectionId: string; kind: string; version: string }> }) {
  const { collectionId, kind, version } = await context.params;
  const sig = new URL(request.url).searchParams.get("sig") ?? "";
  if (!UUID.test(collectionId) || (kind !== "poster" && kind !== "wallpaper") || !/^\d{1,15}$/.test(version)) return missing();
  if (!await verifyArtworkSignature(collectionId, kind, Number(version), sig)) return missing();
  let cache: Cache | undefined;
  try {
    cache = typeof caches === "undefined" ? undefined : await caches.open(CACHE);
    const hit = await cache?.match(request.url);
    if (hit) return hit;
  } catch { cache = undefined; /* An unavailable cache must not block the image. */ }
  let image;
  try { image = await readArtwork(collectionId, kind); }
  catch (error) { if (error instanceof CollectionStorageError) return new Response(null, { status: 503, headers: { "cache-control": "no-store" } }); throw error; }
  if (!image || image.version !== Number(version)) return missing();
  const response = new Response(image.bytes as Uint8Array<ArrayBuffer>, { headers: { "content-type": image.contentType, "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff" } });
  if (cache) { try { await cache.put(request.url, response.clone()); } catch { /* Serve without caching. */ } }
  return response;
}
