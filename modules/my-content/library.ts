import { TorBoxClient, type TorBoxDownload, type TorBoxFile } from "../torbox/client.ts";
import { getTorBoxConfiguration } from "../torbox/config.ts";
import { thumbnailFor } from "./thumbnails.ts";
import type { CollectionItemRef, CustomCollection } from "./collections.ts";

/** A personal video saved to TorBox AirLock as a web download. */
export interface MyContentItem { id: string; webId: number; fileId: number; title: string; fileName: string; size: number | null; addedAt: string | null; href: string; imageUrl: string | null }

const CACHE_MS = 60_000;
let cached: { account: string; expiresAt: number; items: MyContentItem[] } | undefined;

/** YouTube downloads end in the 11-character video ID; ordinary words are not IDs. */
function isVideoId(token: string) {
  return /^[A-Za-z0-9_-]{11}$/.test(token) && !/^[a-z]+$/.test(token) && !/^[A-Z][a-z]+$/.test(token) && !/^\d+$/.test(token);
}

export function myContentTitle(fileName: string): string {
  let title = fileName.replace(/\.[A-Za-z0-9]{2,5}$/, "").trim();
  const bracketed = /\s*[[(]([A-Za-z0-9_-]{11})[\])]$/.exec(title);
  const last = /[\s_-]([A-Za-z0-9_-]{11})$/.exec(title);
  if (bracketed && isVideoId(bracketed[1])) title = title.slice(0, bracketed.index);
  else if (last && isVideoId(last[1])) title = title.slice(0, last.index);
  title = title.replace(/_/g, " ").replace(/\s+/g, " ").trim();
  return title || fileName;
}

export function isMyContentVideo(file: TorBoxFile): boolean {
  if (file.mediaType) return file.mediaType.startsWith("video/");
  return /\.(mkv|mp4|m4v|webm|avi|mov)$/i.test(file.name);
}

export function myContentItems(downloads: TorBoxDownload[]): MyContentItem[] {
  return downloads
    .filter((download) => download.airlocked && download.ready)
    .flatMap((download) => download.files.filter(isMyContentVideo).map((file): MyContentItem => ({
      id: `web:${download.id}:${file.id}`, webId: download.id, fileId: file.id, title: myContentTitle(file.name), fileName: file.name,
      size: file.size, addedAt: download.createdAt ?? null, href: `/watch/web/${download.id}/${file.id}`, imageUrl: thumbnailFor(download.sourceUrl),
    })))
    .sort((left, right) => (right.addedAt ?? "").localeCompare(left.addedAt ?? "") || left.title.localeCompare(right.title));
}

async function accountKey() {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(getTorBoxConfiguration().apiKey ?? ""));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Cached per isolate so tab switches do not list the TorBox account again. */
export async function listMyContent(client: Pick<TorBoxClient, "listWebDownloads"> = new TorBoxClient()): Promise<MyContentItem[]> {
  const account = await accountKey();
  if (cached && cached.account === account && cached.expiresAt > Date.now()) return cached.items;
  const items = myContentItems(await client.listWebDownloads());
  cached = { account, expiresAt: Date.now() + CACHE_MS, items };
  return items;
}

/** A collection as viewers see it; `missing` lists, for admins only, videos no longer in AirLock. */
export interface MyContentCollection { id: string; name: string; description: string; items: MyContentItem[]; missing: Array<{ id: string; title: string | null }>; refs?: CollectionItemRef[] }

export function resolveCollections(collections: CustomCollection[], items: MyContentItem[], admin: boolean): MyContentCollection[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  return collections.map((collection) => {
    const resolved: MyContentItem[] = []; const missing: MyContentCollection["missing"] = [];
    for (const ref of collection.items) {
      const id = `web:${ref.id}:${ref.fileId}`; const item = byId.get(id);
      if (item) resolved.push(ref.title ? { ...item, title: ref.title } : item);
      else if (admin) missing.push({ id, title: ref.title ?? null });
    }
    return { id: collection.id, name: collection.name, description: collection.description, items: resolved, missing, ...(admin ? { refs: collection.items } : {}) };
  });
}

interface MyContentSources { list: () => Promise<MyContentItem[]>; collections: () => Promise<CustomCollection[]> }
const defaultSources: MyContentSources = {
  list: () => listMyContent(),
  // Loaded on demand so callers that only list videos stay independent of collection storage.
  collections: async () => (await import("./collections.ts")).listCollections(),
};

/** Videos plus collections; a collection storage outage (e.g. migration not yet run) keeps the videos. */
export async function loadMyContent(admin: boolean, sources: MyContentSources = defaultSources): Promise<{ items: MyContentItem[]; collections: MyContentCollection[]; collectionsAvailable: boolean; collectionsNeedMigration: boolean }> {
  let needMigration = false;
  const [items, collections] = await Promise.all([
    sources.list(),
    sources.collections().catch((error: unknown) => {
      const failure = error as { code?: unknown; missingTable?: unknown } | null;
      if (failure?.code !== "collection_storage_unavailable") throw error;
      needMigration = failure.missingTable === true;
      return null;
    }),
  ]);
  return { items, collections: collections ? resolveCollections(collections, items, admin) : [], collectionsAvailable: collections !== null, collectionsNeedMigration: needMigration };
}
