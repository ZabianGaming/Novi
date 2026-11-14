import { TorBoxClient, type TorBoxDownload, type TorBoxFile } from "../torbox/client.ts";
import { getTorBoxConfiguration } from "../torbox/config.ts";
import { thumbnailFor } from "./thumbnails.ts";
import { pruneVideoDurations, videoDurations } from "./durations.ts";
import type { DurationStore } from "./duration-store.ts";
import type { CollectionItemRef, CustomCollection } from "./collections.ts";

/** A personal video saved to TorBox AirLock as a web download. */
export interface MyContentItem { id: string; webId: number; fileId: number; title: string; fileName: string; size: number | null; addedAt: string | null; href: string; imageUrl: string | null; durationSeconds: number | null }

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
      size: file.size, addedAt: download.createdAt ?? null, href: `/watch/web/${download.id}/${file.id}`, imageUrl: thumbnailFor(download.sourceUrl), durationSeconds: null,
    })))
    .sort((left, right) => (right.addedAt ?? "").localeCompare(left.addedAt ?? "") || left.title.localeCompare(right.title));
}

async function accountKey() {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(getTorBoxConfiguration().apiKey ?? ""));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Cached per isolate so tab switches do not list the TorBox account again. */
export async function listMyContent(client: Pick<TorBoxClient, "listWebDownloads"> & Partial<Pick<TorBoxClient, "getWebVideoDuration">> = new TorBoxClient(), durationStore?: DurationStore | null): Promise<MyContentItem[]> {
  const account = await accountKey();
  if (cached && cached.account === account && cached.expiresAt > Date.now()) return cached.items;
  let items = myContentItems(await client.listWebDownloads());
  if (client.getWebVideoDuration) {
    // Loaded on demand so listing videos does not depend on Supabase being configured.
    const store = durationStore !== undefined ? durationStore : (await import("./duration-store.ts")).supabaseDurationStore;
    const durations = await videoDurations(account, items, (webId, fileId) => client.getWebVideoDuration!(webId, fileId), undefined, store);
    items = items.map((item) => ({ ...item, durationSeconds: durations.get(`${item.webId}:${item.fileId}`) ?? null }));
    // The listing is complete (the client refuses partial ones), so it can drive the monthly cleanup.
    await pruneVideoDurations(items.map((item) => `${item.webId}:${item.fileId}`), store);
  }
  // Keep a list with runtimes still missing only briefly, so they appear on the next load.
  const complete = items.every((item) => item.durationSeconds !== null) || !client.getWebVideoDuration;
  cached = { account, expiresAt: Date.now() + (complete ? CACHE_MS : 5_000), items };
  return items;
}

/** A collection as viewers see it; `missing` lists, for admins only, videos no longer in AirLock. */
export interface MyContentCollection {
  id: string; name: string; description: string; items: MyContentItem[]; missing: Array<{ id: string; title: string | null }>;
  /** Poster and wallpaper after fallbacks: the upload, the other upload, the first video thumbnail. */
  posterUrl: string | null; wallpaperUrl: string | null;
  refs?: CollectionItemRef[]; artwork?: { poster: boolean; wallpaper: boolean };
}
export type ArtworkUrls = Map<string, { poster?: string; wallpaper?: string }>;

export function resolveCollections(collections: CustomCollection[], items: MyContentItem[], admin: boolean, artwork: ArtworkUrls = new Map()): MyContentCollection[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  return collections.map((collection) => {
    const resolved: MyContentItem[] = []; const missing: MyContentCollection["missing"] = [];
    for (const ref of collection.items) {
      const id = `web:${ref.id}:${ref.fileId}`; const item = byId.get(id);
      if (item) resolved.push(ref.title ? { ...item, title: ref.title } : item);
      else if (admin) missing.push({ id, title: ref.title ?? null });
    }
    const uploads = artwork.get(collection.id) ?? {};
    const thumbnail = resolved.find((item) => item.imageUrl)?.imageUrl ?? null;
    return {
      id: collection.id, name: collection.name, description: collection.description, items: resolved, missing,
      posterUrl: uploads.poster ?? uploads.wallpaper ?? thumbnail, wallpaperUrl: uploads.wallpaper ?? uploads.poster ?? thumbnail,
      ...(admin ? { refs: collection.items, artwork: { poster: Boolean(uploads.poster), wallpaper: Boolean(uploads.wallpaper) } } : {}),
    };
  });
}

type ArtworkVersions = Map<string, Partial<Record<"poster" | "wallpaper", number>>>;
interface MyContentSources {
  list: () => Promise<MyContentItem[]>;
  collections: () => Promise<CustomCollection[]>;
  artwork?: () => Promise<ArtworkVersions>;
  sign?: (collectionId: string, kind: "poster" | "wallpaper", version: number) => Promise<string | null>;
}
const defaultSources: MyContentSources = {
  list: () => listMyContent(),
  // Loaded on demand so callers that only list videos stay independent of collection storage.
  collections: async () => (await import("./collections.ts")).listCollections(),
  artwork: async () => (await import("./artwork.ts")).listArtworkVersions(),
  sign: async (collectionId, kind, version) => (await import("./artwork-urls.ts")).signedArtworkUrl(collectionId, kind, version),
};

function storageOutage(error: unknown) {
  const failure = error as { code?: unknown; missingTable?: unknown } | null;
  if (failure?.code !== "collection_storage_unavailable") throw error;
  return { missingTable: failure.missingTable === true };
}

/** This person's saved places, or an empty map while progress storage is unavailable. */
export async function loadMyContentProgress(userId: string): Promise<{ progress: Record<string, import("./progress.ts").MyContentProgress>; progressAvailable: boolean }> {
  try { return { progress: await (await import("./progress.ts")).listMyContentProgress(userId), progressAvailable: true }; }
  catch (error) { storageOutage(error); return { progress: {}, progressAvailable: false }; }
}

/** Videos plus collections; a collection or artwork storage outage (e.g. migration not yet run) keeps the videos. */
export async function loadMyContent(admin: boolean, sources: MyContentSources = defaultSources): Promise<{ items: MyContentItem[]; collections: MyContentCollection[]; collectionsAvailable: boolean; collectionsNeedMigration: boolean; artworkNeedsMigration: boolean }> {
  let needMigration = false; let artworkNeedsMigration = false;
  const [items, collections, versions] = await Promise.all([
    sources.list(),
    sources.collections().catch((error: unknown) => { needMigration = storageOutage(error).missingTable; return null; }),
    (sources.artwork?.() ?? Promise.resolve(new Map() as ArtworkVersions)).catch((error: unknown) => { artworkNeedsMigration = storageOutage(error).missingTable; return new Map() as ArtworkVersions; }),
  ]);
  const urls: ArtworkUrls = new Map();
  if (collections && sources.sign) {
    for (const collection of collections) {
      const entry: { poster?: string; wallpaper?: string } = {};
      for (const kind of ["poster", "wallpaper"] as const) {
        const version = versions.get(collection.id)?.[kind];
        const url = version ? await sources.sign(collection.id, kind, version) : null;
        if (url) entry[kind] = url;
      }
      urls.set(collection.id, entry);
    }
  }
  return { items, collections: collections ? resolveCollections(collections, items, admin, urls) : [], collectionsAvailable: collections !== null, collectionsNeedMigration: needMigration, artworkNeedsMigration };
}
