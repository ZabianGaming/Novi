import type { CatalogItem } from "@/modules/tvdb/client";
export function mobileCatalogItems(popular: CatalogItem[], recent: CatalogItem[], filter: string) {
  const merged = [...new Map([...popular, ...recent].map((item) => [item.tvdbId, item])).values()];
  return filter === "recent" ? [...recent].sort((a, b) => (b.releaseDate || b.year || "").localeCompare(a.releaseDate || a.year || "")) : filter === "popular" ? popular : filter === "az" ? [...merged].sort((a, b) => a.name.localeCompare(b.name)) : merged;
}
