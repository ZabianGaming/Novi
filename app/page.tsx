import { ContentBrowser } from "./content-browser";
import { getTvdbConfiguration } from "@/modules/tvdb/config";
import { TvdbClient, type DiscoverCatalog } from "@/modules/tvdb/client";

export const dynamic = "force-dynamic";

export default async function Home() {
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

  return <ContentBrowser configured={configuration.configured} unavailable={unavailable} trending={catalog.trending} newReleases={catalog.newReleases} />;
}
