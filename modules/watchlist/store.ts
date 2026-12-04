
export type WatchlistMediaType = "movie" | "series" | "book";
export interface WatchlistItem { mediaType: WatchlistMediaType; mediaId: string; title: string; imageUrl: string | null; year: string | null; metadata: Record<string, unknown>; addedAt: string }

export async function listWatchlist(userId: string, mediaType?: WatchlistMediaType | null): Promise<WatchlistItem[]> {
  return (await import("../accounts/personal-data-cloud.ts")).cloudListWatchlist(userId, mediaType);
}

export async function setWatchlistItem(userId: string, item: Omit<WatchlistItem, "addedAt">, starred: boolean) {
  return (await import("../accounts/personal-data-cloud.ts")).cloudSetWatchlist(userId, item, starred);
}

