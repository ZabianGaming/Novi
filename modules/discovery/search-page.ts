import type { CatalogItem } from "../tvdb/client";

export type SearchSort = "relevance" | "release-asc" | "release-desc";
export interface SearchPage { data: CatalogItem[]; nextOffset: number | null; }

/** Sort the complete retrieved pool before paging; unknown dates always come last. */
export function searchPage(items: CatalogItem[], sort: SearchSort, offset = 0, limit = 36): SearchPage {
  const ordered = [...items];
  if (sort !== "relevance") ordered.sort((left, right) => {
    const a = dateKey(left), b = dateKey(right);
    if (!a) return b ? 1 : 0;
    if (!b) return -1;
    return sort === "release-asc" ? a.localeCompare(b) : b.localeCompare(a);
  });
  const data = ordered.slice(offset, offset + limit);
  return { data, nextOffset: offset + data.length < ordered.length ? offset + data.length : null };
}

function dateKey(item: CatalogItem) {
  if (item.releaseDate && /^\d{4}-\d{2}-\d{2}$/.test(item.releaseDate) && Number.isFinite(Date.parse(item.releaseDate))) return item.releaseDate;
  return item.year && /^\d{4}$/.test(item.year) ? `${item.year}-01-01` : null;
}
