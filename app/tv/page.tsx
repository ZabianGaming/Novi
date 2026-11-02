import { redirect } from "next/navigation";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { listWatchlist } from "@/modules/watchlist/store";
import { listPlaybackProgress } from "@/modules/playback/progress-store";
import { readContinueDismissals } from "@/modules/playback/continue-store";
import { TvdbClient, type CatalogItem } from "@/modules/tvdb/client";
import { getTvdbConfiguration } from "@/modules/tvdb/config";
import { rankTrending } from "@/modules/discovery/trending";
import { householdPlays } from "@/modules/discovery/household";
import { getRuntimeBindings } from "@/modules/runtime";
import { ensureNoviSchema } from "@/modules/persistence";
import { resolveContinueWatching, watchlistCatalogItem } from "../home-personal-rows";
import { TvShell } from "./interface-shell";
import { TvBrowse } from "./browse";
import { browseKey, watchlistPage, type BrowseItem } from "./browse-model";
import { TvSettingsScreen } from "./interface-settings";
import { boundedPage, tvTitleHref, tvView } from "./interface-model";
import { TvSearchScreen } from "./search-screen";

export const dynamic = "force-dynamic";
export default async function TvHome({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getNoviUser(); if (!user) redirect("/login?returnTo=%2Ftv");
  const parameters = await searchParams, view = tvView(parameters.view), client = new TvdbClient();
  const heading = { home: "Home", movie: "Movies", series: "Shows", watchlist: "Watchlist", search: "Search", settings: "Settings" }[view];
  if (view === "settings") return <TvShell active={view}><TvSettingsScreen owner={user.id} displayName={user.displayName}/></TvShell>;
  if (view === "search") {
    const query = typeof parameters.q === "string" ? parameters.q.trim().slice(0, 120) : "", offset = boundedPage(parameters.offset);
    let items: CatalogItem[] = [], next: number | null = null, error = "";
    if (query.length >= 2) { try { const page = await client.findTitlesPage(query, "all", "relevance", offset); items = page.data; next = page.nextOffset !== null && page.nextOffset <= 420 ? page.nextOffset : null; } catch { error = "Search is unavailable. Try again shortly."; } }
    return <TvShell active={view}><TvSearchScreen owner={user.id} query={query} offset={offset} items={items} next={next} error={error}/></TvShell>;
  }
  if (view === "watchlist") {
    let items: CatalogItem[] = [], error = false;
    try { items = (await listWatchlist(user.id)).flatMap(watchlistCatalogItem).filter(item => Number.isSafeInteger(item.tvdbId) && item.tvdbId > 0); } catch { error = true; }
    const offset = watchlistPage(items.length,boundedPage(parameters.offset,6000));
    return <TvShell active={view}><TvBrowse owner={user.id} heading="Watchlist" rails={[]} grid={{items:items.slice(offset,offset + 30).map(item => ({...item,href:tvTitleHref(item)})),offset,total:items.length}} error={error} notice={error ? 'Your watchlist could not be loaded. Try again when your connection is restored.' : undefined} /></TvShell>;
  }
  const configured = getTvdbConfiguration().configured;
  const discovery = configured ? Promise.all([client.discover(), householdPlays(getRuntimeBindings().DB)]).catch(() => null) : Promise.resolve(null);
  const personal = await Promise.allSettled([listWatchlist(user.id), listPlaybackProgress(user.id), readContinueDismissals(user.id)]);
  const saved = personal[0].status === "fulfilled" ? personal[0].value.flatMap(watchlistCatalogItem).filter(item => Number.isSafeInteger(item.tvdbId) && item.tvdbId > 0) : [];
  const history = personal[1].status === "fulfilled" ? personal[1].value : [];
  const dismissals = personal[2].status === "fulfilled" ? personal[2].value : {};
  let trending: CatalogItem[] = [], releases: CatalogItem[] = [], unavailable = false;
  if (configured) {
    const result = await discovery;
    if (result) { const [catalog, plays] = result; trending = rankTrending(catalog.trendingPool.filter(item => view === "home" || item.mediaType === view), { plays: plays.current, previousPlays: plays.previous }); releases = catalog.newReleases; }
    else unavailable = true;
  }
  const continuing = await resolveContinueWatching(history, [...trending, ...releases], async (type, id) => client.getTitle(type, id).catch(() => null), async id => {
    const database = getRuntimeBindings().DB; if (!database) return new Set<string>();
    try { await ensureNoviSchema(database); const rows = await database.prepare("SELECT season_number AS seasonNumber,episode_number AS episodeNumber FROM media_assets WHERE tvdb_id=? AND media_type='series' AND state='stored'").bind(id).all<{ seasonNumber: number | null; episodeNumber: number | null }>(); return new Set(rows.results.filter(row => row.seasonNumber !== null && row.episodeNumber !== null).map(row => `${row.seasonNumber}:${row.episodeNumber}`)); } catch { return new Set<string>(); }
  }, dismissals);
  const visible = (items: CatalogItem[]) => items.filter(item => view === "home" || item.mediaType === view).slice(0, 12);
  const progress = continuing.filter(item => view === "home" || item.mediaType === view).slice(0, 12);
  const toBrowse = (item: CatalogItem): BrowseItem => ({...item,href:tvTitleHref(item)});
  const continued: BrowseItem[] = progress.map(item => ({...item,overview:[...trending,...releases,...saved].find(candidate => browseKey(candidate) === browseKey(item))?.overview || item.title.overview || null,href:tvTitleHref(item,item.target),play:{title:item.title,target:item.target,label:item.label}}));
  const rails = [
    {id:'continue',title:'Continue Watching',items:continued},
    {id:'trending',title: view === 'movie' ? 'Trending movies' : view === 'series' ? 'Trending shows' : 'Trending',items:visible(trending).map(toBrowse)},
    {id:'watchlist',title:'Your Watchlist',items:visible(saved).map(toBrowse)},
    {id:'releases',title:'New releases',items:visible(releases).map(toBrowse)},
  ];
  const featured = rails.find(rail => rail.items.length)?.items[0];
  const backdrop = configured && featured ? await client.getBackdrop(featured.mediaType,featured.tvdbId).catch(() => null) : null;
  const notices = [personal.some(result => result.status === 'rejected') ? 'Some saved titles or progress could not be loaded. Refresh to retry.' : '',!configured ? 'Catalog setup is required on the server.' : unavailable ? 'The discovery catalog is temporarily unavailable. Your saved titles are still available.' : ''].filter(Boolean);
  return <TvShell active={view}><TvBrowse owner={user.id} heading={heading} rails={rails} artwork={featured && backdrop ? {key:browseKey(featured),src:backdrop.imageUrl} : null} notice={notices.join(' ') || undefined} error={personal.some(result => result.status === 'rejected') || unavailable} /></TvShell>;
}
