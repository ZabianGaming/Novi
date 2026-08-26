"use client";

import { useEffect, useMemo, useState } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import type { CatalogGenre } from "@/modules/tvdb/genres";
import type { TrendingItem } from "@/modules/discovery/trending";
import type { RecommendedTitle } from "@/modules/discovery/recommend";
import { DEFAULT_ACCOUNT, type UserAccount } from "@/modules/accounts/model";
import { getActiveAccount } from "@/modules/accounts/client";
import { NoviMark } from "./novi-mark";
import { CatalogHeader } from "./catalog-header";
import { CatalogSearch } from "./catalog-search";
import { CardRail, titleHref } from "./catalog-card";
import { fetchTitleDetail, loadRecommendations } from "./recommendations-client";
import { playbackHref, playbackKey, readPlaybackHistory, resumable, subscribePlaybackHistory, syncPlaybackHistory, type PlaybackHistoryItem } from "./playback-history";
import { acquireWatch, contextFor, type ActionTitle, type EpisodeActionTarget, type RequestTarget } from "./acquisition-client";
import styles from "./content-browser.module.css";
import { isUpcomingRelease, releaseLabel } from "@/modules/tvdb/release";
import type { WatchlistItem } from "@/modules/watchlist/store";

export type CatalogView = "home" | "series" | "movie";

interface Props { configured: boolean; unavailable: boolean; trending: Record<CatalogView, TrendingItem[]>; newReleases: CatalogItem[]; upcoming: CatalogItem[]; genres: readonly CatalogGenre[]; view: CatalogView }
interface ContinueItem { id: string; tvdbId: number; mediaType: CatalogItem["mediaType"]; name: string; imageUrl: string | null; year: string | null; label: string; detail: string; progress: number | null; title: ActionTitle; target: RequestTarget }

export function ContentBrowser({ configured, unavailable, trending, newReleases, upcoming, genres, view }: Props) {
  const [account, setAccount] = useState<UserAccount>(DEFAULT_ACCOUNT);
  const [history, setHistory] = useState<PlaybackHistoryItem[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [continueItems, setContinueItems] = useState<ContinueItem[]>([]);
  const [continueBusy, setContinueBusy] = useState<string | null>(null);
  const [continueMessage, setContinueMessage] = useState<string | null>(null);
  const [taste, setTaste] = useState<{ token: string; items: RecommendedTitle[] } | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [watchlist, setWatchlist] = useState<CatalogItem[]>([]);

  const visibleTrending = useMemo(() => trending[view] ?? [], [trending, view]);
  const visibleNew = useMemo(() => filterView(newReleases, view), [newReleases, view]);
  const visibleUpcoming = useMemo(() => filterView(upcoming, view), [upcoming, view]);
  const catalog = useMemo(() => [...visibleTrending, ...visibleNew, ...visibleUpcoming], [visibleNew, visibleTrending, visibleUpcoming]);

  useEffect(() => {
    const refresh = () => { setAccount(getActiveAccount()); setHistory(readPlaybackHistory()); setHistoryLoaded(true); };
    const frame = requestAnimationFrame(refresh);
    void syncPlaybackHistory().then((items) => { setHistory(items); setHistoryLoaded(true); });
    void fetch("/api/v1/auth/session", { cache: "no-store" }).then((response) => response.json()).then((value) => { const session = value as { configured?: boolean; user?: { id: string; displayName: string; role: "owner" | "member" } | null }; if (session.configured && session.user) setAccount({ ...session.user, createdAt: new Date().toISOString() }); }).catch(() => undefined);
    const unsubscribe = subscribePlaybackHistory(refresh);
    return () => { cancelAnimationFrame(frame); unsubscribe(); };
  }, []);

  useEffect(() => { let cancelled = false; void fetch("/api/v1/watchlist", { cache: "no-store" }).then((response) => response.json()).then((value) => { const payload = value as { items?: WatchlistItem[] }; if (!cancelled) setWatchlist((payload.items ?? []).flatMap(watchlistCatalogItem)); }).catch(() => undefined); return () => { cancelled = true; }; }, []);

  useEffect(() => {
    if (!historyLoaded) return;
    let cancelled = false;
    resolveContinueWatching(history, catalog).then((items) => { if (!cancelled) setContinueItems(items); });
    return () => { cancelled = true; };
  }, [catalog, history, historyLoaded]);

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
  const heroUpcoming = hero ? isUpcomingRelease(hero) : false;

  async function continueNext(item: ContinueItem) {
    if (!item.title || !item.target) return;
    setContinueBusy(item.id); setContinueMessage(null);
    try {
      const href = await acquireWatch(item.title, item.target, setContinueMessage);
      window.location.assign(playbackHref(href, contextFor(item.title, item.target)));
    } catch (error) { setContinueMessage(error instanceof Error ? error.message : "Novi could not prepare the next episode."); setContinueBusy(null); }
  }

  if (!configured) return <main className={styles.setupPage}><CatalogHeader section={view} account={account} onSearch={() => setSearchOpen(true)} searchDisabled /><section className={styles.setupCard}><span className={styles.setupMark}>N</span><p className={styles.eyebrow}>Catalog setup</p><h1>Connect TheTVDB to begin browsing.</h1><p>Novi only displays real metadata. Add <code>TVDB_API_KEY</code> to the server environment, then reload this page.</p><a href="https://thetvdb.com/api-information" target="_blank" rel="noreferrer">Get a TheTVDB API key <span aria-hidden="true">↗</span></a><small>Metadata provided by TheTVDB · Credentials remain server-side</small></section></main>;
  if (unavailable || !hero) return <main className={styles.setupPage}><CatalogHeader section={view} account={account} onSearch={() => setSearchOpen(true)} /><section className={styles.setupCard}><span className={styles.setupMark}>N</span><p className={styles.eyebrow}>Catalog unavailable</p><h1>We couldn’t load the catalog.</h1><p>TheTVDB is configured, but its catalog could not be reached. Try reloading in a moment.</p></section></main>;

  return <main className={styles.browser} id="top">
    <CatalogHeader section={view} account={account} onSearch={() => setSearchOpen(true)} />
    <section className={styles.hero} style={{ "--hero-image": `url("${hero.imageUrl}")` } as React.CSSProperties}><div className={styles.heroShade} /><div className={styles.heroContent}><p className={styles.eyebrow}>{heroUpcoming ? `Coming ${releaseLabel(hero.releaseDate) || hero.year || "soon"}` : view === "series" ? "Number one TV show this week" : view === "movie" ? "Number one movie this week" : "Number one on Novi this week"}</p><h1>{hero.name}</h1><div className={styles.meta}><span>{hero.year || "Year unknown"}</span><span>{hero.mediaType === "series" ? "Series" : "Movie"}</span><span>TVDB</span></div>{hero.overview ? <p className={styles.heroOverview}>{hero.overview}</p> : null}<div className={styles.heroActions}><a className={styles.primaryAction} href={titleHref(hero)}>View details</a><a className={styles.secondaryAction} href={titleHref(hero)}>{heroUpcoming ? "See release details" : "Request or watch"} <span aria-hidden="true">›</span></a></div></div></section>
    <div className={styles.rails}>
      <ContinueRail items={visibleContinue} loaded={historyLoaded} busy={continueBusy} message={continueMessage} onNext={continueNext} account={account} />
      <section className={styles.railSection} id="watchlist" aria-labelledby="watchlist-title"><div className={styles.railHeading}><div><h2 id="watchlist-title">{view === "series" ? "My TV Watchlist" : view === "movie" ? "My Movie Watchlist" : "My Watchlist"}</h2><p>Titles you starred to save for later</p></div>{visibleWatchlist.length ? <span>{visibleWatchlist.length} titles</span> : null}</div>{visibleWatchlist.length ? <CardRail items={visibleWatchlist} label="watchlist titles" /> : <div className={styles.continueEmpty}>Star a title on its details page and it will appear here.</div>}</section>
      <section className={styles.railSection} id="trending" aria-labelledby="trending-title">
        <div className={styles.railHeading}><div><h2 id="trending-title">{view === "series" ? "Trending TV shows" : view === "movie" ? "Trending movies" : "Trending this week"}</h2><p>Ranked by rating, how new it is, and what this household is watching</p></div><span>Week of {weekLabel()}</span></div>
        <CardRail items={visibleTrending} label="trending titles" />
      </section>
      <CategoryRail genres={genres} view={view} />
      <section className={styles.railSection} id="new" aria-labelledby="new-title">
        <div className={styles.railHeading}><div><h2 id="new-title">{view === "series" ? "New TV shows" : view === "movie" ? "New movies" : "New this year"}</h2><p>Recently released and newly airing</p></div><span>{visibleNew.length} titles</span></div>
        <CardRail items={visibleNew} label="new titles" />
      </section>
      <section className={styles.railSection} id="for-you" aria-labelledby="for-you-title">
        <div className={styles.railHeading}><div><h2 id="for-you-title">For you</h2><p>Chosen from the genres {account.displayName} actually finishes</p></div>{recommendations.length ? <span>{recommendations.length} titles</span> : null}</div>
        {historyLoaded && !history.length ? <div className={styles.recommendationEmpty}><span aria-hidden="true">✦</span><div><h3>Your recommendations start here.</h3><p>Watch a title and Novi will tune this row to the kinds of stories you choose.</p></div></div>
          : recommending ? <div className={styles.recommendationEmpty}><span aria-hidden="true">✦</span><div><h3>Reading your watch history…</h3><p>Novi is working out which genres you keep coming back to.</p></div></div>
          : recommendations.length ? <CardRail items={recommendations} label="recommendations" />
          : <div className={styles.recommendationEmpty}><span aria-hidden="true">✦</span><div><h3>Not enough to go on yet.</h3><p>Finish a title or two and this row will fill with more of what you like.</p></div></div>}
      </section>
      {visibleUpcoming.length ? <section className={styles.railSection} id="upcoming" aria-labelledby="upcoming-title"><div className={styles.railHeading}><div><h2 id="upcoming-title">Upcoming</h2><p>Announced movies and shows with a future premiere date</p></div><span>{visibleUpcoming.length} titles</span></div><CardRail items={visibleUpcoming} label="upcoming titles" /></section> : null}
    </div>
    <footer className={styles.footer}><strong><NoviMark size={18} id="novi-footer" />NOVI</strong><span>Real catalog data from TheTVDB</span><span>Watching as {account.displayName}</span></footer>
    {searchOpen ? <CatalogSearch scope={view === "home" ? "all" : view} onClose={() => setSearchOpen(false)} /> : null}
  </main>;
}

function CategoryRail({ genres, view }: { genres: readonly CatalogGenre[]; view: CatalogView }) {
  const suffix = view === "home" ? "" : `&type=${view}`;
  return <section className={styles.railSection} id="categories" aria-labelledby="categories-title">
    <div className={styles.railHeading}><div><h2 id="categories-title">Browse by category</h2><p>Every genre TheTVDB tracks, for movies and TV alike</p></div><a className={styles.railLink} href={`/browse${view === "home" ? "" : `?genre=${genres[0]?.slug ?? "action"}${suffix}`}`}>See all <b aria-hidden="true">›</b></a></div>
    <nav className={styles.chipRow} aria-label="Categories">
      {genres.map((genre) => <a key={genre.slug} className={styles.chip} href={`/browse?genre=${genre.slug}${suffix}`}>{genre.name}</a>)}
    </nav>
  </section>;
}

function ContinueRail({ items, loaded, busy, message, onNext, account }: { items: ContinueItem[]; loaded: boolean; busy: string | null; message: string | null; onNext: (item: ContinueItem) => void; account: UserAccount }) {
  return <section className={styles.railSection} id="continue-watching" aria-labelledby="continue-title"><div className={styles.railHeading}><div><h2 id="continue-title">Continue Watching</h2><p>Resume or play the next episode for {account.displayName}</p></div>{items.length ? <span>{items.length} titles</span> : null}</div>{loaded && !items.length ? <div className={styles.continueEmpty}>Titles you start will appear here for this profile.</div> : <div className={styles.continueRail}>{items.map((item) => <ContinueCard key={item.id} item={item} busy={busy === item.id} onNext={onNext} />)}</div>}{message ? <p className={styles.continueMessage} aria-live="polite">{message}</p> : null}</section>;
}

function ContinueCard({ item, busy, onNext }: { item: ContinueItem; busy: boolean; onNext: (item: ContinueItem) => void }) {
  const body = <><div className={styles.continueImage}>{item.imageUrl ? <img src={item.imageUrl} alt="" loading="lazy" /> : <span>{item.name.slice(0, 1)}</span>}<i>{item.mediaType === "series" ? "Series" : "Movie"}</i>{item.progress !== null ? <em><b style={{ width: `${item.progress}%` }} /></em> : null}</div><div className={styles.continueCopy}><span>{item.label}</span><h3>{item.name}</h3><p>{item.detail}</p></div></>;
  return <button className={styles.continueCard} type="button" disabled={busy} onClick={() => onNext(item)} aria-label={`${item.label}: ${item.name}`}>{body}{busy ? <strong>Preparing…</strong> : null}</button>;
}

async function resolveContinueWatching(history: PlaybackHistoryItem[], catalog: CatalogItem[]): Promise<ContinueItem[]> {
  const latest = [...history].sort((left, right) => Date.parse(right.watchedAt) - Date.parse(left.watchedAt));
  const groups = [...new Map(latest.map((item) => [`${item.mediaType}:${item.tvdbId}`, latest.filter((candidate) => candidate.mediaType === item.mediaType && candidate.tvdbId === item.tvdbId)])).entries()].slice(0, 20);
  const items = await Promise.all(groups.map(async ([, titleHistory]): Promise<ContinueItem | null> => {
    const recent = titleHistory[0];
    const catalogItem = catalog.find((item) => item.mediaType === recent.mediaType && item.tvdbId === recent.tvdbId);
    if (recent.mediaType === "movie") {
      const progress = titleHistory.find(resumable);
      if (!progress?.playbackHref) return null;
      const metadata = await fetchTitleDetail("movie", progress.tvdbId);
      const title: ActionTitle = { tvdbId: progress.tvdbId, mediaType: "movie", name: progress.name, year: progress.year, releaseDate: metadata?.releaseDate, imdbId: progress.imdbId, imageUrl: progress.imageUrl || catalogItem?.imageUrl || metadata?.imageUrl || null, isAnime: metadata?.genres.some((genre) => genre.toLowerCase() === "anime") };
      return { id: progress.key, tvdbId: progress.tvdbId, mediaType: "movie", name: progress.name, imageUrl: title.imageUrl || null, year: progress.year, label: "Resume movie", detail: `${progressPercent(progress)}% watched`, progress: progressPercent(progress), title, target: { kind: "title" } };
    }
    const progress = titleHistory.find(resumable);
    if (progress?.playbackHref) {
      const metadata = await fetchTitleDetail("series", progress.tvdbId);
      const episode = metadata?.seasons.flatMap((season) => season.episodes).find((item) => item.seasonNumber === progress.seasonNumber && item.episodeNumber === progress.episodeNumber);
      const title: ActionTitle = { tvdbId: progress.tvdbId, mediaType: "series", name: progress.name, year: progress.year, releaseDate: metadata?.releaseDate, imdbId: progress.imdbId || metadata?.imdbId, imageUrl: progress.imageUrl || catalogItem?.imageUrl || metadata?.imageUrl || null, isAnime: metadata?.genres.some((genre) => genre.toLowerCase() === "anime") };
      const target: EpisodeActionTarget = { kind: "episode", seasonNumber: progress.seasonNumber!, episodeNumber: progress.episodeNumber!, absoluteNumber: episode?.absoluteNumber, episodeTvdbId: progress.episodeTvdbId || episode?.tvdbId || 0, episodeName: progress.episodeName || episode?.name || `Episode ${progress.episodeNumber}`, releaseDate: episode?.aired };
      return { id: progress.key, tvdbId: progress.tvdbId, mediaType: "series", name: progress.name, imageUrl: title.imageUrl || null, year: progress.year, label: "Resume episode", detail: `S${progress.seasonNumber} E${progress.episodeNumber}${episode?.absoluteNumber !== null && episode?.absoluteNumber !== undefined ? ` · Absolute ${episode.absoluteNumber}` : ""} · ${target.episodeName}`, progress: progressPercent(progress), title, target };
    }
    if (!titleHistory.some((item) => item.completed)) return null;
    const detail = await fetchTitleDetail("series", recent.tvdbId);
    if (!detail) return null;
    const local = await fetchLocalEpisodeKeys(detail.tvdbId);
    const completed = new Set(titleHistory.filter((item) => item.completed).map((item) => item.key));
    const episodes = detail.seasons.flatMap((season) => season.episodes).filter((episode) => episode.seasonNumber > 0 && (!isUpcomingRelease({ releaseDate: episode.aired }) || local.has(`${episode.seasonNumber}:${episode.episodeNumber}`))).sort((left, right) => left.seasonNumber - right.seasonNumber || left.episodeNumber - right.episodeNumber);
    const next = episodes.find((episode) => !completed.has(playbackKey({ mediaType: "series", tvdbId: detail.tvdbId, seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber })));
    if (!next) return null;
    const title: ActionTitle = { tvdbId: detail.tvdbId, mediaType: "series", name: detail.name, year: detail.year, releaseDate: detail.releaseDate, imdbId: detail.imdbId, imageUrl: detail.imageUrl, isAnime: detail.genres.some((genre) => genre.toLowerCase() === "anime") };
    const target: EpisodeActionTarget = { kind: "episode", seasonNumber: next.seasonNumber, episodeNumber: next.episodeNumber, absoluteNumber: next.absoluteNumber, episodeTvdbId: next.tvdbId, episodeName: next.name, releaseDate: next.aired };
    return { id: `next:${detail.tvdbId}:${next.tvdbId}`, tvdbId: detail.tvdbId, mediaType: "series", name: detail.name, imageUrl: detail.imageUrl, year: detail.year, label: "Watch next episode", detail: `S${next.seasonNumber} E${next.episodeNumber} · ${next.name}`, progress: null, title, target };
  }));
  return items.filter((item): item is ContinueItem => Boolean(item));
}

function filterView(items: CatalogItem[], view: CatalogView) { return view === "home" ? items : items.filter((item) => item.mediaType === view); }
function watchlistCatalogItem(item: WatchlistItem): CatalogItem[] { if (item.mediaType !== "movie" && item.mediaType !== "series") return []; return [{ tvdbId: Number(item.mediaId), mediaType: item.mediaType, name: item.title, slug: null, imageUrl: item.imageUrl, year: item.year, releaseDate: typeof item.metadata.releaseDate === "string" ? item.metadata.releaseDate : null, overview: typeof item.metadata.overview === "string" ? item.metadata.overview : null, score: 0 }]; }
function progressPercent(item: PlaybackHistoryItem) { return item.durationSeconds ? Math.max(1, Math.min(99, Math.round(item.positionSeconds / item.durationSeconds * 100))) : 0; }
function weekLabel() { return new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" }); }
async function fetchLocalEpisodeKeys(tvdbId: number) { try { const response = await fetch(`/api/v1/library/status?tvdbId=${tvdbId}&mediaType=series`, { cache: "no-store" }); if (!response.ok) return new Set<string>(); const payload = await response.json() as { entries?: Array<{ seasonNumber: number | null; episodeNumber: number | null; state: string }> }; return new Set((payload.entries ?? []).filter((entry) => entry.state === "stored" && entry.seasonNumber !== null && entry.episodeNumber !== null).map((entry) => `${entry.seasonNumber}:${entry.episodeNumber}`)); } catch { return new Set<string>(); } }
