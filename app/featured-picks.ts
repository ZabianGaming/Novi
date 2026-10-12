import type { CatalogItem } from "@/modules/tvdb/client";

/** Mix chart leaders with newer releases without repeating titles or featuring future releases. */
export function featuredPicks(trending: CatalogItem[], releases: CatalogItem[], today: string) {
  const mixed = trending.flatMap((item, index) => [item, releases[index]].filter(Boolean));
  mixed.push(...releases.slice(trending.length));
  const seen = new Set<string>();
  return mixed.filter((item) => {
    const key = `${item.mediaType}:${item.tvdbId}`;
    if (seen.has(key) || (item.releaseDate && item.releaseDate.slice(0, 10) > today)) return false;
    seen.add(key);
    return true;
  }).slice(0, 8);
}
