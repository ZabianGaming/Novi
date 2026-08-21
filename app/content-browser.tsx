"use client";
/* eslint-disable @next/next/no-html-link-for-pages */

import { FormEvent, useEffect, useMemo, useState } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import styles from "./content-browser.module.css";

const HISTORY_KEY = "novi:watch-history:v1";

interface HistoryItem {
  tvdbId: number;
  mediaType: CatalogItem["mediaType"];
  name: string;
  year: string | null;
  watchedAt: string;
}

interface Props {
  configured: boolean;
  unavailable: boolean;
  trending: CatalogItem[];
  newReleases: CatalogItem[];
}

export function ContentBrowser({ configured, unavailable, trending, newReleases }: Props) {
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<CatalogItem[]>([]);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        const stored = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]") as unknown;
        if (Array.isArray(stored)) setHistory(stored.filter(isHistoryItem));
      } catch {
        localStorage.removeItem(HISTORY_KEY);
      }
      setHistoryLoaded(true);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const recommendations = useMemo(() => recommend([...trending, ...newReleases], history), [history, newReleases, trending]);
  const hero = trending[0] ?? newReleases[0] ?? null;

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = String(new FormData(event.currentTarget).get("query") ?? "").trim();
    if (query.length < 2) return;
    setSearching(true);
    setSearchMessage(null);
    try {
      const response = await fetch(`/api/v1/metadata/tvdb/search?query=${encodeURIComponent(query)}`);
      const payload = await response.json() as { data?: CatalogItem[]; detail?: string };
      if (!response.ok) throw new Error(payload.detail || "Search is unavailable.");
      setSearchResults(payload.data ?? []);
      setSearchMessage(payload.data?.length ? null : "No matching movies or shows found.");
    } catch (error) {
      setSearchResults([]);
      setSearchMessage(error instanceof Error ? error.message : "Search is unavailable.");
    } finally {
      setSearching(false);
    }
  }

  if (!configured) {
    return (
      <main className={styles.setupPage}>
        <Header onSearch={() => setSearchOpen(true)} searchDisabled />
        <section className={styles.setupCard}>
          <span className={styles.setupMark}>N</span>
          <p className={styles.eyebrow}>Catalog setup</p>
          <h1>Connect TheTVDB to begin browsing.</h1>
          <p>Novi only displays real metadata. Add <code>TVDB_API_KEY</code> to the server environment, then reload this page.</p>
          <a href="https://thetvdb.com/api-information" target="_blank" rel="noreferrer">Get a TheTVDB API key <span aria-hidden="true">↗</span></a>
          <small>Metadata provided by TheTVDB · Credentials remain server-side</small>
        </section>
      </main>
    );
  }

  if (unavailable || !hero) {
    return (
      <main className={styles.setupPage}>
        <Header onSearch={() => setSearchOpen(true)} />
        <section className={styles.setupCard}>
          <span className={styles.setupMark}>N</span>
          <p className={styles.eyebrow}>Catalog unavailable</p>
          <h1>We couldn’t load the catalog.</h1>
          <p>TheTVDB is configured, but its catalog could not be reached. Try reloading in a moment.</p>
        </section>
      </main>
    );
  }

  return (
    <main className={styles.browser} id="top">
      <Header onSearch={() => setSearchOpen(true)} />
      <section className={styles.hero} style={{ "--hero-image": `url("${hero.imageUrl}")` } as React.CSSProperties}>
        <div className={styles.heroShade} />
        <div className={styles.heroContent}>
          <p className={styles.eyebrow}>Featured on Novi</p>
          <h1>{hero.name}</h1>
          <div className={styles.meta}><span>{hero.year || "Year unknown"}</span><span>{hero.mediaType === "series" ? "Series" : "Movie"}</span><span>TVDB</span></div>
          {hero.overview ? <p className={styles.heroOverview}>{hero.overview}</p> : null}
          <div className={styles.heroActions}>
            <a className={styles.primaryAction} href={titleHref(hero)}><span aria-hidden="true">▶</span> View details</a>
            <a className={styles.secondaryAction} href={titleHref(hero)}>Request or watch <span aria-hidden="true">›</span></a>
          </div>
        </div>
      </section>

      <div className={styles.rails}>
        <ContentRail title="Trending now" subtitle="Popular movies and series" items={trending} />
        <ContentRail title="New this year" subtitle="Recently released and newly airing" items={newReleases} />
        <section className={styles.railSection} id="for-you" aria-labelledby="for-you-title">
          <div className={styles.railHeading}><div><h2 id="for-you-title">For you</h2><p>Based on your watch history on this device</p></div></div>
          {historyLoaded && history.length === 0 ? (
            <div className={styles.recommendationEmpty}><span aria-hidden="true">✦</span><div><h3>Your recommendations start here.</h3><p>Watch a title and Novi will tune this row to the kinds of stories you choose.</p></div></div>
          ) : <CardRail items={recommendations} />}
        </section>
      </div>

      <footer className={styles.footer}><strong>NOVI</strong><span>Real catalog data from TheTVDB</span><span>Private, modular, and built around your library</span></footer>

      {searchOpen ? (
        <div className={styles.searchLayer} role="dialog" aria-modal="true" aria-label="Search catalog">
          <div className={styles.searchTop}>
            <form onSubmit={search} className={styles.searchForm}>
              <span aria-hidden="true">⌕</span>
              <label className={styles.srOnly} htmlFor="catalog-search">Search movies and series</label>
              <input id="catalog-search" name="query" type="search" minLength={2} maxLength={120} placeholder="Titles, movies, and series" required />
              <button type="submit" disabled={searching}>{searching ? "Searching…" : "Search"}</button>
            </form>
            <button className={styles.closeSearch} type="button" onClick={() => setSearchOpen(false)} aria-label="Close search">×</button>
          </div>
          <div className={styles.searchResults} aria-live="polite" aria-busy={searching}>
            {searchMessage ? <p className={styles.searchMessage}>{searchMessage}</p> : null}
            {searchResults.length ? <CardGrid items={searchResults} /> : null}
          </div>
        </div>
      ) : null}
    </main>
  );
}

function Header({ onSearch, searchDisabled = false }: { onSearch: () => void; searchDisabled?: boolean }) {
  return (
    <header className={styles.header}>
      <a className={styles.brand} href="/" aria-label="Novi home">NOVI</a>
      <nav className={styles.nav} aria-label="Catalog navigation"><a href="/">Home</a><a href="#trending">TV Shows</a><a href="#trending">Movies</a><a href="#for-you">For You</a><a href="/settings">Settings</a></nav>
      <button className={styles.searchButton} type="button" onClick={onSearch} disabled={searchDisabled}><span aria-hidden="true">⌕</span><span>Search</span></button>
      <a className={styles.settingsLink} href="/settings" aria-label="Open settings">⚙</a>
    </header>
  );
}

function ContentRail({ title, subtitle, items }: { title: string; subtitle: string; items: CatalogItem[] }) {
  const id = title.toLowerCase().replaceAll(" ", "-");
  return <section className={styles.railSection} id={title.startsWith("Trending") ? "trending" : id} aria-labelledby={`${id}-title`}><div className={styles.railHeading}><div><h2 id={`${id}-title`}>{title}</h2><p>{subtitle}</p></div><span>{items.length} titles</span></div><CardRail items={items} /></section>;
}

function CardRail({ items }: { items: CatalogItem[] }) {
  return <div className={styles.cardRail}>{items.map((item) => <ContentCard item={item} key={`${item.mediaType}:${item.tvdbId}`} />)}</div>;
}

function CardGrid({ items }: { items: CatalogItem[] }) {
  return <div className={styles.cardGrid}>{items.map((item) => <ContentCard item={item} key={`${item.mediaType}:${item.tvdbId}`} />)}</div>;
}

function ContentCard({ item }: { item: CatalogItem }) {
  return (
    <article className={styles.card}>
      <a href={titleHref(item)} aria-label={`View details for ${item.name}`}>
        <div className={styles.poster}>{item.imageUrl ? <img src={item.imageUrl} alt="" loading="lazy" /> : <span>{item.name.slice(0, 1)}</span>}<span className={styles.cardType}>{item.mediaType === "series" ? "Series" : "Movie"}</span></div>
        <div className={styles.cardBody}><h3>{item.name}</h3><div className={styles.cardMeta}><span>{item.year || "—"}</span><span>TVDB</span></div>{item.overview ? <p>{item.overview}</p> : <p>Open for full title details and availability.</p>}<span className={styles.cardLink}>Details, request & watch <b aria-hidden="true">›</b></span></div>
      </a>
    </article>
  );
}

function titleHref(item: Pick<CatalogItem, "mediaType" | "tvdbId">) { return `/title/${item.mediaType}/${item.tvdbId}`; }

function recommend(catalog: CatalogItem[], history: HistoryItem[]) {
  if (!history.length) return [];
  const seen = new Set(history.map((item) => `${item.mediaType}:${item.tvdbId}`));
  const seriesCount = history.filter((item) => item.mediaType === "series").length;
  const preferred = seriesCount >= history.length / 2 ? "series" : "movie";
  const watchedYears = history.map((item) => Number(item.year)).filter(Number.isFinite);
  const averageYear = watchedYears.length ? watchedYears.reduce((sum, year) => sum + year, 0) / watchedYears.length : new Date().getFullYear();
  return [...new Map(catalog.map((item) => [`${item.mediaType}:${item.tvdbId}`, item])).values()]
    .filter((item) => !seen.has(`${item.mediaType}:${item.tvdbId}`))
    .sort((left, right) => score(right) - score(left))
    .slice(0, 18);
  function score(item: CatalogItem) { return (item.mediaType === preferred ? 100 : 0) - Math.abs(Number(item.year || averageYear) - averageYear) + item.score / 1000; }
}

function isHistoryItem(value: unknown): value is HistoryItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<HistoryItem>;
  return Number.isSafeInteger(item.tvdbId) && (item.mediaType === "series" || item.mediaType === "movie") && typeof item.name === "string" && typeof item.watchedAt === "string";
}
