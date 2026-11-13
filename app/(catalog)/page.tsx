import {getNoviUser} from "@/modules/accounts/supabase-server";
import {listWatchlist} from "@/modules/watchlist/store";
import {listPlaybackProgress} from "@/modules/playback/progress-store";
import {readContinueDismissals} from "@/modules/playback/continue-store";
import {ensureNoviSchema} from "@/modules/persistence";
import {resolveContinueWatching} from "../home-personal-rows";
import { ContentBrowser, type CatalogView } from "../content-browser";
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
  // Personal rows load alongside discovery, under the request's authenticated user.
  const personalPromise = getNoviUser().then(async user => {
    if (!user) return {account:undefined,watchlist:[],history:[],dismissals:{}};
    const [saved,progress,dismissed] = await Promise.allSettled([listWatchlist(user.id),listPlaybackProgress(user.id),readContinueDismissals(user.id)]);
    return {account:{id:user.id,displayName:user.displayName,role:user.role,createdAt:""},watchlist:saved.status==="fulfilled"?saved.value:[],history:progress.status==="fulfilled"?progress.value:[],dismissals:dismissed.status==="fulfilled"?dismissed.value:{}};
  });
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

  const personal = await personalPromise;
  const client = new TvdbClient();
  const continueItems = configuration.configured ? await resolveContinueWatching(personal.history,[...trending[view],...newReleases,...upcoming],async (mediaType,id) => { try { return await client.getTitle(mediaType,id); } catch { return null; } },async id => {
    const database=getRuntimeBindings().DB;if(!database)return new Set<string>();
    try { await ensureNoviSchema(database);const rows=await database.prepare("SELECT season_number AS seasonNumber,episode_number AS episodeNumber FROM media_assets WHERE tvdb_id=? AND media_type='series' AND state='stored'").bind(id).all<{seasonNumber:number|null;episodeNumber:number|null}>();return new Set(rows.results.filter(row=>row.seasonNumber!==null&&row.episodeNumber!==null).map(row=>`${row.seasonNumber}:${row.episodeNumber}`)); } catch { return new Set<string>(); }
  },personal.dismissals) : [];
  return <ContentBrowser key={view} initialDismissals={personal.dismissals} initialAccount={personal.account} initialWatchlist={personal.watchlist} initialHistory={personal.history} initialContinueItems={continueItems} initialSearchOpen={parameters.search === "1"} configured={configuration.configured} unavailable={unavailable} trending={trending} newReleases={newReleases} upcoming={upcoming} genres={CATALOG_GENRES} view={view} />;
}
