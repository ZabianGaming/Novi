import type { CatalogItem } from "@/modules/tvdb/client";
import type { ContinueItem } from "../home-personal-rows";
export type BrowseItem = Pick<CatalogItem, "mediaType" | "tvdbId" | "name" | "imageUrl" | "thumbnailUrl" | "year" | "overview"> & {
  href: string; detail?: string; progress?: number | null; positionSeconds?: number | null;
  play?: Pick<ContinueItem, "title" | "target" | "label">;
};
export type BrowseRail = { id: string; title: string; items: BrowseItem[] };
export const browseKey = (item: Pick<BrowseItem, "mediaType" | "tvdbId">) => `${item.mediaType}:${item.tvdbId}`;
export function watchlistPage(length: number, requested: number, size = 30) {
  return Math.min(Math.floor(requested / size) * size, Math.max(0, Math.ceil(length / size) - 1) * size);
}
