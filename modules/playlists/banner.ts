import type { PlaylistItem } from "./store.ts";

type BackdropReader = (mediaType: "movie" | "series", id: number) => Promise<{ imageUrl: string } | null>;

/** Bounded fallback across current members only; do not substitute poster artwork. */
export async function playlistBanner(items: PlaylistItem[], read: BackdropReader) {
  for (const item of items.slice(0, 3)) {
    try {
      const art = await read(item.mediaType, Number(item.mediaId));
      if (art) return art.imageUrl;
    } catch { break; } // Provider outages should leave a plain, usable playlist row.
  }
  return null;
}
