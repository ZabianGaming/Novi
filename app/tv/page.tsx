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
import { TvShell, TvCard, TvRail } from "./interface-shell";
import { TvSettingsActions } from "./interface-settings";
import { boundedPage, tvTitleHref, tvView } from "./interface-model";
import styles from "./interface.module.css";

export const dynamic = "force-dynamic";
export default async function TvHome({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getNoviUser(); if (!user) redirect("/login?returnTo=%2Ftv");
  const parameters = await searchParams, view = tvView(parameters.view), client = new TvdbClient();
  const heading = { home: "Home", movie: "Movies", series: "Shows", watchlist: "Watchlist", search: "Search", settings: "Settings" }[view];
  if (view === "settings") return <TvShell active={view}><h1>Settings</h1><section className={styles.settings}><h2>Account</h2><p>Signed in as {user.displayName}</p><TvSettingsActions /><h2>Remote</h2><p>Use arrows to move, OK to select, and Back to close menus or return. Home leaves Novi; playback pauses when the app is hidden.</p><h2>Updates</h2><p>Reopen Novi to load the latest TV interface. LG Developer Mode renewal is managed separately on your TV.</p><a className={styles.button} href="/account">Account settings on the full website</a><details><summary>Development tools</summary><p>Try the proposed TV layout and controls using sample content.</p><a className={styles.button} href="/tv/design">Open TV design preview</a></details></section></TvShell>;
  if (view === "search") {
    const query = typeof parameters.q === "string" ? parameters.q.trim().slice(0, 120) : "", offset = boundedPage(parameters.offset);
    let items: CatalogItem[] = [], next: number | null = null, error = "";
    if (query.length >= 2) { try { const page = await client.findTitlesPage(query, "all", "relevance", offset); items = page.data; next = page.nextOffset !== null && page.nextOffset <= 420 ? page.nextOffset : null; } catch { error = "Search is unavailable. Try again shortly."; } }
    return <TvShell active={view}><h1>Search</h1><form action="/tv" method="get" className={styles.search}><input type="hidden" name="view" value="search" /><label htmlFor="tv-search">Movie or show title</label><div><input id="tv-search" name="q" type="search" minLength={2} maxLength={120} defaultValue={query} required data-tv-arrow-exit="" /><button type="submit">Search</button></div></form>{error ? <p role="alert">{error}</p> : query.length >= 2 ? <><h2>Results for “{query}”</h2>{items.length ? <div className={styles.grid}>{items.map(item => <TvCard key={`${item.mediaType}:${item.tvdbId}`} item={item} />)}</div> : <p>No matching titles found.</p>}{next !== null ? <a className={styles.button} href={`/tv?view=search&q=${encodeURIComponent(query)}&offset=${next}`}>Next results</a> : null}</> : <p>Enter at least two characters, then choose Search.</p>}</TvShell>;
  }
  if (view === "watchlist") {
    let items: CatalogItem[] = [], error = false;
    try { items = (await listWatchlist(user.id)).flatMap(watchlistCatalogItem).filter(item => Number.isSafeInteger(item.tvdbId) && item.tvdbId > 0); } catch { error = true; }
    const offset = Math.min(Math.floor(boundedPage(parameters.offset, 6000) / 30) * 30, Math.max(0, Math.ceil(items.length / 30) - 1) * 30);
    return <TvShell active={view}><h1>Watchlist</h1>{error ? <p role="alert">Your watchlist could not be loaded. Try refreshing the app.</p> : items.length ? <><div className={styles.grid}>{items.slice(offset, offset + 30).map(item => <TvCard key={`${item.mediaType}:${item.tvdbId}`} item={item} />)}</div><div className={styles.buttons}>{offset > 0 ? <a className={styles.button} href={`/tv?view=watchlist&offset=${Math.max(0, offset - 30)}`}>Previous titles</a> : null}{offset + 30 < items.length ? <a className={styles.button} href={`/tv?view=watchlist&offset=${offset + 30}`}>Next titles</a> : null}</div></> : <p>Save a movie or show from its title screen to see it here.</p>}</TvShell>;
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
  return <TvShell active={view}><div className={styles.heading}><h1>{heading}</h1><p>Watching as {user.displayName}</p></div>{personal.some(result => result.status === "rejected") ? <p role="status">Some saved titles or progress could not be loaded. Refresh to retry.</p> : null}
    {progress.length ? <TvRail title="Continue Watching">{progress.map(item => <TvCard key={item.id} item={item} detail={item.detail} progress={item.progress} href={tvTitleHref(item, item.target)} />)}</TvRail> : null}
    {visible(saved).length ? <TvRail title="Your Watchlist">{visible(saved).map(item => <TvCard key={`${item.mediaType}:${item.tvdbId}`} item={item} />)}</TvRail> : null}
    {!configured || unavailable ? <p role="status">{!configured ? "Catalog setup is required on the server." : "The discovery catalog is temporarily unavailable. Your saved titles are still available."}</p> : null}
    {visible(trending).length ? <TvRail title="Trending">{visible(trending).map(item => <TvCard key={`${item.mediaType}:${item.tvdbId}`} item={item} />)}</TvRail> : null}
    {visible(releases).length ? <TvRail title="New releases">{visible(releases).map(item => <TvCard key={`${item.mediaType}:${item.tvdbId}`} item={item} />)}</TvRail> : null}
  </TvShell>;
}
