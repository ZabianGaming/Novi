import { BrowseView } from "./browse-view";
import { getTvdbConfiguration } from "@/modules/tvdb/config";
import { TvdbClient, type GenreCatalogItem } from "@/modules/tvdb/client";
import { CATALOG_GENRES, findGenre } from "@/modules/tvdb/genres";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 36;

export default async function Browse({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const parameters = await searchParams;
  const genre = findGenre(first(parameters.genre)) ?? CATALOG_GENRES[0];
  const requested = first(parameters.type);
  const mediaType = requested === "series" || requested === "movie" ? requested : "all";
  const configuration = getTvdbConfiguration();
  let items: GenreCatalogItem[] = [];
  let unavailable = false;

  if (configuration.configured) {
    try { items = await new TvdbClient().browseGenres([genre.slug], mediaType, 0, PAGE_SIZE); }
    catch { unavailable = true; }
  }

  return <BrowseView configured={configuration.configured} unavailable={unavailable} genres={CATALOG_GENRES} genre={genre} mediaType={mediaType} items={items} pageSize={PAGE_SIZE} />;
}

function first(value: string | string[] | undefined) { return Array.isArray(value) ? value[0] : value; }
