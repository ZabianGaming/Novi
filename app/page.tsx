import { ContentBrowser, type CatalogView } from "./content-browser";
import { getTvdbConfiguration } from "@/modules/tvdb/config";
import { TvdbClient, type CatalogItem } from "@/modules/tvdb/client";
import { CATALOG_GENRES } from "@/modules/tvdb/genres";
import { householdPlays } from "@/modules/discovery/household";
import { rankTrending, type TrendingItem } from "@/modules/discovery/trending";
import { getRuntimeBindings } from "@/modules/runtime";

export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const parameters = await searchParams;
  const tab = parameters.tab;
  const view: CatalogView = tab === "series" || tab === "movie" ? tab : "home";
  const configuration = getTvdbConfiguration();
  let trending: Record<CatalogView, TrendingItem[]> = { home: [], series: [], movie: [] };
  let newReleases: CatalogItem[] = [];
  let upcoming: CatalogItem[] = [];
  let unavailable = false;

  if (configuration.configured) {
    try {
      const [catalog, plays] = await Promise.all([new TvdbClient().discover(), householdPlays(getRuntimeBindings().DB)]);
      const options = { plays: plays.current, previousPlays: plays.previous };
      trending = {
        home: rankTrending(catalog.trendingPool, options),
        series: rankTrending(catalog.trendingPool.filter((item) => item.mediaType === "series"), options),
        movie: rankTrending(catalog.trendingPool.filter((item) => item.mediaType === "movie"), options),
      };
      newReleases = catalog.newReleases;
      upcoming = catalog.upcoming ?? [];
    } catch {
      unavailable = true;
    }
  }

  return <ContentBrowser initialSearchOpen={parameters.search === "1"} configured={configuration.configured} unavailable={unavailable} trending={trending} newReleases={newReleases} upcoming={upcoming} genres={CATALOG_GENRES} view={view} />;
}
