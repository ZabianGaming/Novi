import { canonicalYoutubeUrl, youtubeVideoId } from "../network/youtube.ts";
import { getTorBoxConfiguration } from "../torbox/config.ts";
import type { ImportInput } from "./import-store.ts";

export const importIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ImportInputError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

export function parseImportInput(value: unknown): ImportInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ImportInputError("Send an import request as JSON.");
  const { id, links, collectionIds, saveToAirLock, newCollectionName } = value as Record<string, unknown>;
  if (typeof id !== "string" || !importIdPattern.test(id)) throw new ImportInputError("Choose a valid import request ID.");
  if (!Array.isArray(links) || links.length === 0 || links.length > 100) throw new ImportInputError("Paste one or more YouTube video links.");
  if (!Array.isArray(collectionIds) || collectionIds.length > 100 || !collectionIds.every((entry): entry is string => typeof entry === "string" && importIdPattern.test(entry))) {
    throw new ImportInputError("Choose existing collections.");
  }
  if (newCollectionName !== undefined && (typeof newCollectionName !== "string" || !newCollectionName.trim() || newCollectionName.trim().length > 120)) {
    throw new ImportInputError("Enter a collection name of up to 120 characters.");
  }
  if (typeof saveToAirLock !== "boolean" || (!saveToAirLock && collectionIds.length === 0 && !newCollectionName)) throw new ImportInputError("Choose or create a collection, or save the videos to AirLock.");
  const videoIds = new Set<string>();
  for (const [index, link] of links.entries()) {
    const canonical = typeof link === "string" ? canonicalYoutubeUrl(link) : null;
    const videoId = canonical ? youtubeVideoId(new URL(canonical)) : null;
    if (!videoId) throw new ImportInputError(`Link ${index + 1} must point to a single YouTube video.`);
    videoIds.add(videoId);
  }
  if (videoIds.size > 10) throw new ImportInputError("Import up to 10 unique videos at a time.");
  return { id: id.toLowerCase(), videoIds: [...videoIds], collectionIds: [...new Set(collectionIds.map(entry => entry.toLowerCase()))].sort(), saveToAirLock,
    ...(typeof newCollectionName === "string" ? { newCollectionName: newCollectionName.trim() } : {}) };
}

export async function readImportInput(request: Request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) throw new ImportInputError("Send a JSON request.", 415);
  const reader = request.body?.getReader();
  if (!reader) throw new ImportInputError("Send an import request as JSON.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 32_768) {
        await reader.cancel().catch(() => undefined);
        throw new ImportInputError("The import request is too large.", 413);
      }
      text += decoder.decode(value, { stream: true });
    }
    return parseImportInput(JSON.parse(text + decoder.decode()));
  } catch (error) {
    if (error instanceof ImportInputError) throw error;
    throw new ImportInputError("Send an import request as JSON.");
  } finally { reader.releaseLock(); }
}

export async function importProviderScope() {
  const { apiKey } = getTorBoxConfiguration();
  if (!apiKey) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(apiKey));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
