import { ContentBrowser, type CatalogView } from "./content-browser";
import { getTvdbConfiguration } from "@/modules/tvdb/config";
import { TvdbClient, type DiscoverCatalog } from "@/modules/tvdb/client";

export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const tab = (await searchParams).tab;
  const view: CatalogView = tab === "series" || tab === "movie" ? tab : "home";
  const configuration = getTvdbConfiguration();
  let catalog: DiscoverCatalog = { trending: [], newReleases: [] };
  let unavailable = false;

  if (configuration.configured) {
    try {
      catalog = await new TvdbClient().discover();
    } catch {
      unavailable = true;
    }
  }

  return <ContentBrowser configured={configuration.configured} unavailable={unavailable} trending={catalog.trending} newReleases={catalog.newReleases} view={view} />;
}
