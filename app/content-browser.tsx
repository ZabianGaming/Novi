"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import type { CatalogGenre } from "@/modules/tvdb/genres";
import type { TrendingItem } from "@/modules/discovery/trending";
import type { RecommendedTitle } from "@/modules/discovery/recommend";
import { DEFAULT_ACCOUNT, type UserAccount } from "@/modules/accounts/model";
import { getActiveAccount } from "@/modules/accounts/client";
import { NoviMark } from "./novi-mark";
import { CatalogHeader } from "./catalog-header";
import { AppLink } from "./app-link";
import { CatalogSearch } from "./catalog-search";
import { MobileCatalog } from "./mobile-catalog";
import { MobileFeatured } from "./mobile-featured";
import { DesktopFeatured } from "./desktop-featured";
import mobile from "./mobile.module.css";
import { CardRail, titleHref } from "./catalog-card";
import { loadRecommendations } from "./recommendations-client";
import { readPlaybackHistory, subscribePlaybackHistory, syncPlaybackHistory, type PlaybackHistoryItem } from "./playback-history";
import styles from "./content-browser.module.css";
import homeStyles from "./home-rows.module.css";
import { HomeMediaCard } from "./home-media-card";
import type { WatchlistItem } from "@/modules/watchlist/store";
import { CardQuickActions, CONTINUE_CHANGED_EVENT } from "./card-quick-actions";
import { continueDismissed, normalizeContinueDismissals, type ContinueDismissals } from "@/modules/playback/continue-dismissals";

import { resolveContinueWatching, watchlistCatalogItem, type ContinueItem } from "./home-personal-rows";

export type CatalogView = "home" | "series" | "movie";

interface Props { configured: boolean; unavailable: boolean; trending: Record<CatalogView, TrendingItem[]>; newReleases: CatalogItem[]; upcoming: CatalogItem[]; genres: readonly CatalogGenre[]; view: CatalogView; initialSearchOpen?: boolean; initialWatchlist?: WatchlistItem[]; initialHistory?: PlaybackHistoryItem[]; initialContinueItems?: ContinueItem[]; initialAccount?: UserAccount; initialDismissals?: ContinueDismissals }


export function ContentBrowser({ configured, unavailable, trending, newReleases, upcoming, genres, view, initialSearchOpen = false, initialWatchlist, initialHistory, initialContinueItems, initialAccount, initialDismissals }: Props) {
  const [account, setAccount] = useState<UserAccount>(initialAccount ?? DEFAULT_ACCOUNT);
  const [history, setHistory] = useState<PlaybackHistoryItem[]>(initialHistory ?? []);
  const [historyLoaded, setHistoryLoaded] = useState(initialHistory !== undefined);
  const [continueItems, setContinueItems] = useState<ContinueItem[]>(initialContinueItems ?? []);
  const [dismissals, setDismissals] = useState<ContinueDismissals>(initialDismissals ?? {});
  const [taste, setTaste] = useState<{ token: string; items: RecommendedTitle[] } | null>(null);
  const [searchOpen, setSearchOpen] = useState(initialSearchOpen);
  const [watchlist, setWatchlist] = useState<CatalogItem[]>(() => (initialWatchlist ?? []).flatMap(watchlistCatalogItem));

  const week = useWeekLabel();
  const visibleTrending = useMemo(() => trending[view] ?? [], [trending, view]);
  const visibleNew = useMemo(() => filterView(newReleases, view), [newReleases, view]);
  const visibleUpcoming = useMemo(() => filterView(upcoming, view), [upcoming, view]);
  const catalog = useMemo(() => [...visibleTrending, ...visibleNew, ...visibleUpcoming], [visibleNew, visibleTrending, visibleUpcoming]);

  useEffect(() => {
    const refresh = () => { if (!initialAccount) setAccount(getActiveAccount()); setHistory(readPlaybackHistory()); setHistoryLoaded(true); };
    const frame = initialHistory === undefined ? requestAnimationFrame(refresh) : null;
    if (initialHistory === undefined) void syncPlaybackHistory().then((items) => { setHistory(items); setHistoryLoaded(true); });
    void fetch("/api/v1/auth/session", { cache: "no-store" }).then((response) => response.json()).then((value) => { const session = value as { configured?: boolean; user?: { id: string; displayName: string; role: "owner" | "member" } | null }; if (session.configured && session.user) setAccount({ ...session.user, createdAt: new Date().toISOString() }); }).catch(() => undefined);
    const unsubscribe = subscribePlaybackHistory(refresh);
    return () => { if (frame !== null) cancelAnimationFrame(frame); unsubscribe(); };
  }, [initialAccount, initialHistory]);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => { void fetch("/api/v1/watchlist", { cache:"no-store" }).then(async response => { if(!response.ok) throw new Error("Watchlist unavailable"); return response.json(); }).then(value => { if(!cancelled) setWatchlist(((value as {items?:WatchlistItem[]}).items ?? []).flatMap(watchlistCatalogItem)); }).catch(() => undefined); };
    if(initialWatchlist === undefined) refresh();
    window.addEventListener("novi:watchlist-changed",refresh);
    return () => { cancelled=true; window.removeEventListener("novi:watchlist-changed",refresh); };
  }, [initialWatchlist]);

  useEffect(() => {
    if (!historyLoaded || (history === initialHistory && initialContinueItems !== undefined && dismissals === initialDismissals)) return;
    let cancelled = false;
    resolveContinueWatching(history, catalog, undefined, undefined, dismissals).then((items) => { if (!cancelled) setContinueItems(items); });
    return () => { cancelled = true; };
  }, [catalog, history, historyLoaded, initialHistory, initialContinueItems, dismissals, initialDismissals]);

  useEffect(() => {
    let cancelled = false;
    const apply = (value: { userId?: string; dismissals?: unknown }) => {
      if (cancelled || value.userId !== account.id) return;
      const next = normalizeContinueDismissals(value.dismissals);
      setDismissals(next);
      setContinueItems(items => items.filter(item => {
        const recent = history.filter(row => row.tvdbId === item.tvdbId && row.mediaType === item.mediaType).sort((a, b) => Date.parse(b.watchedAt) - Date.parse(a.watchedAt))[0];
        return !recent || !continueDismissed(recent, next);
      }));
    };
    const changed = (event: Event) => apply((event as CustomEvent).detail);
    if (initialDismissals === undefined) void fetch("/api/v1/continue-watching", { cache: "no-store" }).then(response => response.ok ? response.json() : null).then(value => { if (value) apply(value); }).catch(() => undefined);
    window.addEventListener(CONTINUE_CHANGED_EVENT, changed);
    return () => { cancelled = true; window.removeEventListener(CONTINUE_CHANGED_EVENT, changed); };
  }, [account.id, initialDismissals, history]);

  const tasteToken = useMemo(() => `${view}|${history.map((item) => `${item.key}@${item.watchedAt}`).sort().join(",")}`, [history, view]);
  const recommendations = taste?.token === tasteToken ? taste.items : [];
  const recommending = configured && historyLoaded && history.length > 0 && taste?.token !== tasteToken;

  useEffect(() => {
    if (!historyLoaded || !configured || !history.length || taste?.token === tasteToken) return;
    let cancelled = false;
    void loadRecommendations(history, view === "home" ? "all" : view).then((items) => { if (!cancelled) setTaste({ token: tasteToken, items }); });
    return () => { cancelled = true; };
  }, [configured, history, historyLoaded, taste?.token, tasteToken, view]);

  const visibleContinue = useMemo(() => continueItems.filter((item) => view === "home" || item.mediaType === view), [continueItems, view]);
  const visibleWatchlist = useMemo(() => watchlist.filter((item) => view === "home" || item.mediaType === view), [watchlist, view]);
  const hero = visibleTrending[0] ?? visibleNew[0] ?? visibleUpcoming[0] ?? null;

  if (!configured) return <main className={styles.setupPage}><CatalogHeader section={view} account={account} onSearch={() => setSearchOpen(true)} searchDisabled /><section className={styles.setupCard}><span className={styles.setupMark}>N</span><p className={styles.eyebrow}>Catalog setup</p><h1>Connect TheTVDB to begin browsing.</h1><p>Novi only displays real metadata. Add <code>TVDB_API_KEY</code> to the server environment, then reload this page.</p><a href="https://thetvdb.com/api-information" target="_blank" rel="noreferrer">Get a TheTVDB API key <span aria-hidden="true">↗</span></a><small>Metadata provided by TheTVDB · Credentials remain server-side</small></section></main>;
  if (unavailable || !hero) return <main className={styles.setupPage}><CatalogHeader section={view} account={account} onSearch={() => setSearchOpen(true)} /><section className={styles.setupCard}><span className={styles.setupMark}>N</span><p className={styles.eyebrow}>Catalog unavailable</p><h1>We couldn’t load the catalog.</h1><p>TheTVDB is configured, but its catalog could not be reached. Try reloading in a moment.</p></section></main>;

  return <main className={`${styles.browser} ${view === "home" ? mobile.homePage : mobile.mediaPage}`} id="top">
    <CatalogHeader section={view} account={account} onSearch={() => setSearchOpen(true)} />
    {view === "home" ? <MobileFeatured items={visibleContinue} trending={visibleTrending} releases={visibleNew} fallback={hero} /> : <MobileCatalog view={view} popular={visibleTrending} recent={visibleNew} />}
    <DesktopFeatured trending={visibleTrending} releases={visibleNew} fallback={hero} />
    <div data-catalog-rails className={`${styles.rails} ${view === "home" ? homeStyles.rows : ""}`}>
      {visibleContinue.length ? <ContinueRail items={visibleContinue} account={account} landscape={view === "home"} /> : null}
      {visibleWatchlist.length ? <section data-catalog-row className={styles.railSection} id="watchlist" aria-labelledby="watchlist-title"><div data-row-heading className={styles.railHeading}><div><h2 id="watchlist-title">{view === "series" ? "My TV Watchlist" : view === "movie" ? "My Movie Watchlist" : "My Watchlist"}</h2><p>Titles you starred to save for later</p></div>{visibleWatchlist.length ? <span>{visibleWatchlist.length} titles</span> : null}</div><CardRail landscape={view === "home"} items={visibleWatchlist} label="watchlist titles" /></section> : null}
      <section data-catalog-row className={styles.railSection} id="trending" aria-labelledby="trending-title">
        <div data-row-heading className={styles.railHeading}><div><h2 id="trending-title">{view === "series" ? "Trending TV shows" : view === "movie" ? "Trending movies" : "Trending this week"}</h2><p>Ranked by rating, how new it is, and what this household is watching</p></div>{week ? <span>Week of {week}</span> : null}</div>
        <CardRail landscape={view === "home"} items={visibleTrending} label="trending titles" />
      </section>
      {view !== "home" ? <CategoryRail genres={genres} view={view} /> : null}
      <section data-catalog-row className={styles.railSection} id="new" aria-labelledby="new-title">
        <div data-row-heading className={styles.railHeading}><div><h2 id="new-title">{view === "series" ? "New TV shows" : view === "movie" ? "New movies" : "New this year"}</h2><p>Recently released and newly airing</p></div><span>{visibleNew.length} titles</span></div>
        <CardRail landscape={view === "home"} items={visibleNew} label="new titles" />
      </section>
      <section data-catalog-row className={styles.railSection} id="for-you" aria-labelledby="for-you-title">
        <div data-row-heading className={styles.railHeading}><div><h2 id="for-you-title">For you</h2><p>Chosen from the genres {account.displayName} actually finishes</p></div>{recommendations.length ? <span>{recommendations.length} titles</span> : null}</div>
        {historyLoaded && !history.length ? <div className={styles.recommendationEmpty}><span aria-hidden="true">✦</span><div><h3>Your recommendations start here.</h3><p>Watch a title and Novi will tune this row to the kinds of stories you choose.</p></div></div>
          : recommending ? <div className={styles.recommendationEmpty}><span aria-hidden="true">✦</span><div><h3>Reading your watch history…</h3><p>Novi is working out which genres you keep coming back to.</p></div></div>
          : recommendations.length ? <CardRail landscape={view === "home"} items={recommendations} label="recommendations" />
          : <div className={styles.recommendationEmpty}><span aria-hidden="true">✦</span><div><h3>Not enough to go on yet.</h3><p>Finish a title or two and this row will fill with more of what you like.</p></div></div>}
      </section>
      {visibleUpcoming.length ? <section data-catalog-row className={styles.railSection} id="upcoming" aria-labelledby="upcoming-title"><div data-row-heading className={styles.railHeading}><div><h2 id="upcoming-title">Upcoming</h2><p>Announced movies and shows with a future premiere date</p></div><span>{visibleUpcoming.length} titles</span></div><CardRail landscape={view === "home"} items={visibleUpcoming} label="upcoming titles" /></section> : null}
      {view === "home" ? <CategoryRail genres={genres} view={view} /> : null}
    </div>
    <footer data-catalog-footer className={styles.footer}><strong data-novi-brand-wordmark="muted"><NoviMark size={18} id="novi-footer" />NOVI</strong><span>Real catalog data from TheTVDB</span><span>Watching as {account.displayName}</span></footer>
    {searchOpen ? <CatalogSearch suggestions={visibleTrending.slice(0, 4).map((item) => item.name)} popularTitles={visibleTrending.slice(0, 12)} scope={view === "home" ? "all" : view} onClose={() => setSearchOpen(false)} /> : null}
  </main>;
}

function CategoryRail({ genres, view }: { genres: readonly CatalogGenre[]; view: CatalogView }) {
  const suffix = view === "home" ? "" : `&type=${view}`;
  return <section data-catalog-row className={styles.railSection} id="categories" aria-labelledby="categories-title">
    <div data-row-heading className={styles.railHeading}><div><h2 id="categories-title">Browse by category</h2><p>Every genre TheTVDB tracks, for movies and TV alike</p></div><a className={styles.railLink} href={`/browse${view === "home" ? "" : `?genre=${genres[0]?.slug ?? "action"}${suffix}`}`}>See all <b aria-hidden="true">›</b></a></div>
    <nav className={styles.chipRow} aria-label="Categories">
      {genres.map((genre) => <a key={genre.slug} className={styles.chip} href={`/browse?genre=${genre.slug}${suffix}`}>{genre.name}</a>)}
    </nav>
  </section>;
}

function ContinueRail({ items, account, landscape = false }: { items: ContinueItem[]; account: UserAccount; landscape?: boolean }) {
  return <section data-catalog-row className={styles.railSection} id="continue-watching" aria-labelledby="continue-title"><div data-row-heading className={styles.railHeading}><div><h2 id="continue-title">{landscape ? `Continue Watching for ${account.displayName}` : "Continue Watching"}</h2><p>Open details and choose how to continue for {account.displayName}</p></div>{items.length ? <span>{items.length} titles</span> : null}</div><div data-continue-rail data-home-media-rail={landscape ? "" : undefined} className={landscape ? homeStyles.continueRail : styles.continueRail}>{items.map((item) => landscape ? <HomeMediaCard key={item.id} item={{ ...item, releaseDate: item.title.releaseDate ?? null, overview: null, slug: null, score: 0 }} href={continueDetailsHref(item)} detail={item.target.kind === "episode" ? item.detail : item.label} progress={item.progress} target={item.target} /> : <ContinueCard key={item.id} item={item} />)}</div></section>;
}

function ContinueCard({ item }: { item: ContinueItem }) {
  const body = <><div className={styles.continueImage}>{item.imageUrl ? <img src={item.imageUrl} alt="" loading="lazy" /> : <span>{item.name.slice(0, 1)}</span>}<i>{item.mediaType === "series" ? "Series" : "Movie"}</i>{item.progress !== null ? <em><b style={{ width: `${item.progress}%` }} /></em> : null}</div><div className={styles.continueCopy}><span>{item.label}</span><h3>{item.name}</h3><p>{item.detail}</p></div></>;
  return <article data-continue-card className={styles.continueCard}><AppLink href={continueDetailsHref(item)} preview={{ name: item.name, imageUrl: item.imageUrl, year: item.year || null, mediaType: item.mediaType }} aria-label={`View details for ${item.name}: ${item.label}`}>{body}</AppLink><CardQuickActions item={{ ...item, releaseDate: item.title.releaseDate ?? null, overview: null, slug: null, score: 0 }} target={item.target} /></article>;
}

function continueDetailsHref(item: ContinueItem) {
  const base = titleHref(item);
  return item.target.kind === "episode" ? `${base}?season=${item.target.seasonNumber}&episode=${item.target.episodeNumber}` : base;
}

function filterView(items: CatalogItem[], view: CatalogView) { return view === "home" ? items : items.filter((item) => item.mediaType === view); }
// The label uses the viewer's local date and locale, which can differ from the
// server's; render it only on the client so hydration cannot mismatch.
function useWeekLabel() { return useSyncExternalStore(noSubscription, weekLabel, () => null); }
function noSubscription() { return () => undefined; }
function weekLabel() { return new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" }); }
