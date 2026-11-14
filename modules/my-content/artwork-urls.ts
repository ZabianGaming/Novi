import type { ArtworkKind } from "./artwork.ts";

/**
 * Artwork links need no session so plain <img> tags work on the web and the TV.
 * They are unguessable: an HMAC over the server, collection, kind and version.
 * A new upload changes the version, so old links stop working.
 */
const encoder = new TextEncoder();
let derived: { secret: string; key: Promise<CryptoKey> } | undefined;

function signingKey(): Promise<CryptoKey> | null {
  const secret = process.env.NOVI_CONFIG_ENCRYPTION_KEY;
  if (!secret) return null;
  if (derived?.secret !== secret) {
    // A purpose-specific key, so the configuration encryption key itself is never used here.
    const key = crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
      .then((base) => crypto.subtle.sign("HMAC", base, encoder.encode("novi-my-content-images")))
      .then((bytes) => crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]));
    derived = { secret, key };
  }
  return derived.key;
}

async function signature(collectionId: string, kind: ArtworkKind, version: number): Promise<string | null> {
  const key = signingKey();
  if (!key) return null;
  const bytes = await crypto.subtle.sign("HMAC", await key, encoder.encode(`${process.env.NOVI_SERVER_ID ?? ""}:${collectionId}:${kind}:${version}`));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A relative link, or null when this deployment has no signing key. */
export async function signedArtworkUrl(collectionId: string, kind: ArtworkKind, version: number): Promise<string | null> {
  const sig = await signature(collectionId, kind, version);
  return sig ? `/api/v1/my-content/images/${collectionId}/${kind}/${version}?sig=${sig}` : null;
}

export async function verifyArtworkSignature(collectionId: string, kind: ArtworkKind, version: number, sig: string): Promise<boolean> {
  const expected = await signature(collectionId, kind, version);
  if (!expected || sig.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index++) difference |= expected.charCodeAt(index) ^ sig.charCodeAt(index);
  return difference === 0;
}
