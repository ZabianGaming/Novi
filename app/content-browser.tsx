"use client";
/* eslint-disable @next/next/no-html-link-for-pages */

import { NoviMark, NoviWordmark } from "./novi-mark";
import { FormEvent, useEffect, useMemo, useState } from "react";
import type { CatalogItem, TitleDetail } from "@/modules/tvdb/client";
import { DEFAULT_ACCOUNT, type UserAccount } from "@/modules/accounts/model";
import { getActiveAccount } from "@/modules/accounts/client";
import { playbackHref, playbackKey, readPlaybackHistory, resumable, subscribePlaybackHistory, syncPlaybackHistory, type PlaybackHistoryItem } from "./playback-history";
import { acquireWatch, contextFor, type ActionTitle, type EpisodeActionTarget } from "./acquisition-client";
import styles from "./content-browser.module.css";

export type CatalogView = "home" | "series" | "movie";

interface Props { configured: boolean; unavailable: boolean; trending: CatalogItem[]; newReleases: CatalogItem[]; view: CatalogView; }
interface ContinueItem { id: string; tvdbId: number; mediaType: CatalogItem["mediaType"]; name: string; imageUrl: string | null; year: string | null; label: string; detail: string; progress: number | null; href: string | null; title?: ActionTitle; target?: EpisodeActionTarget; }

export function ContentBrowser({ configured, unavailable, trending, newReleases, view }: Props) {
  const [account, setAccount] = useState<UserAccount>(DEFAULT_ACCOUNT);
  const [history, setHistory] = useState<PlaybackHistoryItem[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [continueItems, setContinueItems] = useState<ContinueItem[]>([]);
  const [continueBusy, setContinueBusy] = useState<string | null>(null);
  const [continueMessage, setContinueMessage] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<CatalogItem[]>([]);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);
  const catalog = useMemo(() => [...trending, ...newReleases], [newReleases, trending]);
  const visibleTrending = useMemo(() => filterView(trending, view), [trending, view]);
  const visibleNew = useMemo(() => filterView(newReleases, view), [newReleases, view]);

  useEffect(() => {
    const refresh = () => { setAccount(getActiveAccount()); setHistory(readPlaybackHistory()); setHistoryLoaded(true); };
    const frame = requestAnimationFrame(refresh);
    void syncPlaybackHistory().then((items) => { setHistory(items); setHistoryLoaded(true); });
    void fetch("/api/v1/auth/session", { cache: "no-store" }).then((response) => response.json()).then((value) => { const session = value as { configured?: boolean; user?: { id: string; displayName: string; role: "owner" | "member" } | null }; if (session.configured && session.user) setAccount({ ...session.user, createdAt: new Date().toISOString() }); }).catch(() => undefined);
    const unsubscribe = subscribePlaybackHistory(refresh);
    return () => { cancelAnimationFrame(frame); unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!historyLoaded) return;
    let cancelled = false;
    resolveContinueWatching(history, catalog).then((items) => { if (!cancelled) setContinueItems(items); });
    return () => { cancelled = true; };
  }, [catalog, history, historyLoaded]);

  const visibleContinue = useMemo(() => continueItems.filter((item) => view === "home" || item.mediaType === view), [continueItems, view]);
  const recommendations = useMemo(() => recommend([...visibleTrending, ...visibleNew], history), [history, visibleNew, visibleTrending]);
  const hero = visibleTrending[0] ?? visibleNew[0] ?? null;

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = String(new FormData(event.currentTarget).get("query") ?? "").trim();
    if (query.length < 2) return;
    setSearching(true); setSearchMessage(null);
    try {
      const response = await fetch(`/api/v1/metadata/tvdb/search?query=${encodeURIComponent(query)}`);
      const payload = await response.json() as { data?: CatalogItem[]; detail?: string };
      if (!response.ok) throw new Error(payload.detail || "Search is unavailable.");
      const results = filterView(payload.data ?? [], view);
      setSearchResults(results); setSearchMessage(results.length ? null : `No matching ${view === "series" ? "TV shows" : view === "movie" ? "movies" : "movies or shows"} found.`);
    } catch (error) { setSearchResults([]); setSearchMessage(error instanceof Error ? error.message : "Search is unavailable."); }
    finally { setSearching(false); }
  }

  async function continueNext(item: ContinueItem) {
    if (!item.title || !item.target) return;
    setContinueBusy(item.id); setContinueMessage(null);
    try {
      const href = await acquireWatch(item.title, item.target, setContinueMessage);
      window.location.assign(playbackHref(href, contextFor(item.title, item.target)));
    } catch (error) { setContinueMessage(error instanceof Error ? error.message : "Novi could not prepare the next episode."); setContinueBusy(null); }
  }

  if (!configured) return <main className={styles.setupPage}><Header view={view} account={account} onSearch={() => setSearchOpen(true)} searchDisabled /><section className={styles.setupCard}><span className={styles.setupMark}>N</span><p className={styles.eyebrow}>Catalog setup</p><h1>Connect TheTVDB to begin browsing.</h1><p>Novi only displays real metadata. Add <code>TVDB_API_KEY</code> to the server environment, then reload this page.</p><a href="https://thetvdb.com/api-information" target="_blank" rel="noreferrer">Get a TheTVDB API key <span aria-hidden="true">↗</span></a><small>Metadata provided by TheTVDB · Credentials remain server-side</small></section></main>;
  if (unavailable || !hero) return <main className={styles.setupPage}><Header view={view} account={account} onSearch={() => setSearchOpen(true)} /><section className={styles.setupCard}><span className={styles.setupMark}>N</span><p className={styles.eyebrow}>Catalog unavailable</p><h1>We couldn’t load the catalog.</h1><p>TheTVDB is configured, but its catalog could not be reached. Try reloading in a moment.</p></section></main>;

  return <main className={styles.browser} id="top">
    <Header view={view} account={account} onSearch={() => setSearchOpen(true)} />
    <section className={styles.hero} style={{ "--hero-image": `url("${hero.imageUrl}")` } as React.CSSProperties}><div className={styles.heroShade} /><div className={styles.heroContent}><p className={styles.eyebrow}>{view === "series" ? "Featured TV show" : view === "movie" ? "Featured movie" : "Featured on Novi"}</p><h1>{hero.name}</h1><div className={styles.meta}><span>{hero.year || "Year unknown"}</span><span>{hero.mediaType === "series" ? "Series" : "Movie"}</span><span>TVDB</span></div>{hero.overview ? <p className={styles.heroOverview}>{hero.overview}</p> : null}<div className={styles.heroActions}><a className={styles.primaryAction} href={titleHref(hero)}><span aria-hidden="true">▶</span> View details</a><a className={styles.secondaryAction} href={titleHref(hero)}>Request or watch <span aria-hidden="true">›</span></a></div></div></section>
    <div className={styles.rails}>
      <ContinueRail items={visibleContinue} loaded={historyLoaded} busy={continueBusy} message={continueMessage} onNext={continueNext} account={account} />
      <ContentRail title={view === "series" ? "Trending TV shows" : view === "movie" ? "Trending movies" : "Trending now"} subtitle={view === "home" ? "Popular movies and series" : view === "series" ? "Popular series right now" : "Popular films right now"} items={visibleTrending} />
      <ContentRail title={view === "series" ? "New TV shows" : view === "movie" ? "New movies" : "New this year"} subtitle="Recently released and newly airing" items={visibleNew} />
      {view === "home" ? <section className={styles.railSection} id="for-you" aria-labelledby="for-you-title"><div className={styles.railHeading}><div><h2 id="for-you-title">For you</h2><p>Recommendations for {account.displayName}</p></div></div>{historyLoaded && history.length === 0 ? <div className={styles.recommendationEmpty}><span aria-hidden="true">✦</span><div><h3>Your recommendations start here.</h3><p>Watch a title and Novi will tune this row to the kinds of stories you choose.</p></div></div> : <CardRail items={recommendations} />}</section> : null}
    </div>
    <footer className={styles.footer}><strong><NoviMark size={18} id="novi-footer" />NOVI</strong><span>Real catalog data from TheTVDB</span><span>Watching as {account.displayName}</span></footer>
    {searchOpen ? <div className={styles.searchLayer} role="dialog" aria-modal="true" aria-label="Search catalog"><div className={styles.searchTop}><form onSubmit={search} className={styles.searchForm}><span aria-hidden="true">⌕</span><label className={styles.srOnly} htmlFor="catalog-search">Search catalog</label><input id="catalog-search" name="query" type="search" minLength={2} maxLength={120} placeholder={view === "series" ? "Search TV shows" : view === "movie" ? "Search movies" : "Titles, movies, and series"} required /><button type="submit" disabled={searching}>{searching ? "Searching…" : "Search"}</button></form><button className={styles.closeSearch} type="button" onClick={() => setSearchOpen(false)} aria-label="Close search">×</button></div><div className={styles.searchResults} aria-live="polite" aria-busy={searching}>{searchMessage ? <p className={styles.searchMessage}>{searchMessage}</p> : null}{searchResults.length ? <CardGrid items={searchResults} /> : null}</div></div> : null}
  </main>;
}

function Header({ onSearch, searchDisabled = false, view, account }: { onSearch: () => void; searchDisabled?: boolean; view: CatalogView; account: UserAccount }) {
  return <header className={styles.header}><a className={styles.brand} href="/" aria-label="Novi home"><NoviWordmark id="novi-header" /></a><nav className={styles.nav} aria-label="Catalog navigation"><a href="/" aria-current={view === "home" ? "page" : undefined}>Home</a><a href="/?tab=series" aria-current={view === "series" ? "page" : undefined}>TV Shows</a><a href="/?tab=movie" aria-current={view === "movie" ? "page" : undefined}>Movies</a><a href="/#for-you">For You</a><a href="/settings">Settings</a></nav><button className={styles.searchButton} type="button" onClick={onSearch} disabled={searchDisabled}><span aria-hidden="true">⌕</span><span>Search</span></button><a className={styles.profile} href="/settings#accounts" aria-label={`${account.displayName} profile`}><span>{account.displayName.slice(0, 1).toUpperCase()}</span><b>{account.displayName}</b></a></header>;
}

function ContinueRail({ items, loaded, busy, message, onNext, account }: { items: ContinueItem[]; loaded: boolean; busy: string | null; message: string | null; onNext: (item: ContinueItem) => void; account: UserAccount }) {
  return <section className={styles.railSection} id="continue-watching" aria-labelledby="continue-title"><div className={styles.railHeading}><div><h2 id="continue-title">Continue Watching</h2><p>Resume or play the next episode for {account.displayName}</p></div>{items.length ? <span>{items.length} titles</span> : null}</div>{loaded && !items.length ? <div className={styles.continueEmpty}>Titles you start will appear here for this profile.</div> : <div className={styles.continueRail}>{items.map((item) => <ContinueCard key={item.id} item={item} busy={busy === item.id} onNext={onNext} />)}</div>}{message ? <p className={styles.continueMessage} aria-live="polite">{message}</p> : null}</section>;
}

function ContinueCard({ item, busy, onNext }: { item: ContinueItem; busy: boolean; onNext: (item: ContinueItem) => void }) {
  const body = <><div className={styles.continueImage}>{item.imageUrl ? <img src={item.imageUrl} alt="" loading="lazy" /> : <span>{item.name.slice(0, 1)}</span>}<i>{item.mediaType === "series" ? "Series" : "Movie"}</i>{item.progress !== null ? <em><b style={{ width: `${item.progress}%` }} /></em> : null}</div><div className={styles.continueCopy}><span>{item.label}</span><h3>{item.name}</h3><p>{item.detail}</p></div></>;
  return item.href ? <a className={styles.continueCard} href={item.href} aria-label={`${item.label}: ${item.name}`}>{body}</a> : <button className={styles.continueCard} type="button" disabled={busy} onClick={() => onNext(item)} aria-label={`${item.label}: ${item.name}`}>{body}{busy ? <strong>Preparing…</strong> : null}</button>;
}

function ContentRail({ title, subtitle, items }: { title: string; subtitle: string; items: CatalogItem[] }) { const id = title.toLowerCase().replaceAll(" ", "-"); return <section className={styles.railSection} id={id} aria-labelledby={`${id}-title`}><div className={styles.railHeading}><div><h2 id={`${id}-title`}>{title}</h2><p>{subtitle}</p></div><span>{items.length} titles</span></div><CardRail items={items} /></section>; }
function CardRail({ items }: { items: CatalogItem[] }) { return <div className={styles.cardRail}>{items.map((item) => <ContentCard item={item} key={`${item.mediaType}:${item.tvdbId}`} />)}</div>; }
function CardGrid({ items }: { items: CatalogItem[] }) { return <div className={styles.cardGrid}>{items.map((item) => <ContentCard item={item} key={`${item.mediaType}:${item.tvdbId}`} />)}</div>; }
function ContentCard({ item }: { item: CatalogItem }) { return <article className={styles.card}><a href={titleHref(item)} aria-label={`View details for ${item.name}`}><div className={styles.poster}>{item.imageUrl ? <img src={item.imageUrl} alt="" loading="lazy" /> : <span>{item.name.slice(0, 1)}</span>}<span className={styles.cardType}>{item.mediaType === "series" ? "Series" : "Movie"}</span></div><div className={styles.cardBody}><h3>{item.name}</h3><div className={styles.cardMeta}><span>{item.year || "—"}</span><span>TVDB</span></div>{item.overview ? <p>{item.overview}</p> : <p>Open for full title details and availability.</p>}<span className={styles.cardLink}>Details, request & watch <b aria-hidden="true">›</b></span></div></a></article>; }

async function resolveContinueWatching(history: PlaybackHistoryItem[], catalog: CatalogItem[]): Promise<ContinueItem[]> {
  const latest = [...history].sort((left, right) => Date.parse(right.watchedAt) - Date.parse(left.watchedAt));
  const groups = [...new Map(latest.map((item) => [`${item.mediaType}:${item.tvdbId}`, latest.filter((candidate) => candidate.mediaType === item.mediaType && candidate.tvdbId === item.tvdbId)])).entries()].slice(0, 20);
  const items = await Promise.all(groups.map(async ([, titleHistory]): Promise<ContinueItem | null> => {
    const recent = titleHistory[0];
    const catalogItem = catalog.find((item) => item.mediaType === recent.mediaType && item.tvdbId === recent.tvdbId);
    if (recent.mediaType === "movie") {
      const progress = titleHistory.find(resumable);
      if (!progress?.playbackHref) return null;
      const metadata = progress.imageUrl || catalogItem?.imageUrl ? null : await fetchTitle("movie", progress.tvdbId);
      return { id: progress.key, tvdbId: progress.tvdbId, mediaType: "movie", name: progress.name, imageUrl: progress.imageUrl || catalogItem?.imageUrl || metadata?.imageUrl || null, year: progress.year, label: "Resume movie", detail: `${progressPercent(progress)}% watched`, progress: progressPercent(progress), href: progress.playbackHref };
    }
    const progress = titleHistory.find(resumable);
    if (progress?.playbackHref) { const metadata = progress.imageUrl || catalogItem?.imageUrl ? null : await fetchTitle("series", progress.tvdbId); return { id: progress.key, tvdbId: progress.tvdbId, mediaType: "series", name: progress.name, imageUrl: progress.imageUrl || catalogItem?.imageUrl || metadata?.imageUrl || null, year: progress.year, label: "Resume episode", detail: `S${progress.seasonNumber} E${progress.episodeNumber} · ${progress.episodeName || `Episode ${progress.episodeNumber}`}`, progress: progressPercent(progress), href: progress.playbackHref }; }
    if (!titleHistory.some((item) => item.completed)) return null;
    const detail = await fetchTitle("series", recent.tvdbId);
    if (!detail) return null;
    const completed = new Set(titleHistory.filter((item) => item.completed).map((item) => item.key));
    const episodes = detail.seasons.flatMap((season) => season.episodes).filter((episode) => episode.seasonNumber > 0).sort((left, right) => left.seasonNumber - right.seasonNumber || left.episodeNumber - right.episodeNumber);
    const next = episodes.find((episode) => !completed.has(playbackKey({ mediaType: "series", tvdbId: detail.tvdbId, seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber })));
    if (!next) return null;
    const title: ActionTitle = { tvdbId: detail.tvdbId, mediaType: "series", name: detail.name, year: detail.year, imdbId: detail.imdbId, imageUrl: detail.imageUrl };
    const target: EpisodeActionTarget = { kind: "episode", seasonNumber: next.seasonNumber, episodeNumber: next.episodeNumber, episodeTvdbId: next.tvdbId, episodeName: next.name };
    return { id: `next:${detail.tvdbId}:${next.tvdbId}`, tvdbId: detail.tvdbId, mediaType: "series", name: detail.name, imageUrl: detail.imageUrl, year: detail.year, label: "Watch next episode", detail: `S${next.seasonNumber} E${next.episodeNumber} · ${next.name}`, progress: null, href: null, title, target };
  }));
  return items.filter((item): item is ContinueItem => Boolean(item));
}

async function fetchTitle(mediaType: CatalogItem["mediaType"], tvdbId: number) { try { const response = await fetch(`/api/v1/metadata/tvdb/title?mediaType=${mediaType}&tvdbId=${tvdbId}`); if (!response.ok) return null; return (await response.json() as { data?: TitleDetail }).data ?? null; } catch { return null; } }
function filterView(items: CatalogItem[], view: CatalogView) { return view === "home" ? items : items.filter((item) => item.mediaType === view); }
function titleHref(item: Pick<CatalogItem, "mediaType" | "tvdbId">) { return `/title/${item.mediaType}/${item.tvdbId}`; }
function progressPercent(item: PlaybackHistoryItem) { return item.durationSeconds ? Math.max(1, Math.min(99, Math.round(item.positionSeconds / item.durationSeconds * 100))) : 0; }
function recommend(catalog: CatalogItem[], history: PlaybackHistoryItem[]) { if (!history.length) return []; const seen = new Set(history.map((item) => `${item.mediaType}:${item.tvdbId}`)); const seriesCount = history.filter((item) => item.mediaType === "series").length; const preferred = seriesCount >= history.length / 2 ? "series" : "movie"; const watchedYears = history.map((item) => Number(item.year)).filter(Number.isFinite); const averageYear = watchedYears.length ? watchedYears.reduce((sum, year) => sum + year, 0) / watchedYears.length : new Date().getFullYear(); return [...new Map(catalog.map((item) => [`${item.mediaType}:${item.tvdbId}`, item])).values()].filter((item) => !seen.has(`${item.mediaType}:${item.tvdbId}`)).sort((left, right) => score(right) - score(left)).slice(0, 18); function score(item: CatalogItem) { return (item.mediaType === preferred ? 100 : 0) - Math.abs(Number(item.year || averageYear) - averageYear) + item.score / 1000; } }
