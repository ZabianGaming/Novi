"use client";

import { useEffect, useState } from "react";
import type { CatalogGenre } from "@/modules/tvdb/genres";
import type { GenreCatalogItem } from "@/modules/tvdb/client";
import { DEFAULT_ACCOUNT, type UserAccount } from "@/modules/accounts/model";
import { getActiveAccount } from "@/modules/accounts/client";
import { CatalogHeader } from "../catalog-header";
import { CatalogSearch } from "../catalog-search";
import { CardGrid, cardKey } from "../catalog-card";
import styles from "../content-browser.module.css";

type MediaFilter = "all" | "series" | "movie";
const FILTERS: Array<{ value: MediaFilter; label: string }> = [{ value: "all", label: "All" }, { value: "movie", label: "Movies" }, { value: "series", label: "TV Shows" }];

interface Props { configured: boolean; unavailable: boolean; genres: readonly CatalogGenre[]; genre: CatalogGenre; mediaType: MediaFilter; items: GenreCatalogItem[]; pageSize: number }

export function BrowseView({ configured, unavailable, genres, genre, mediaType, items, pageSize }: Props) {
  const [account, setAccount] = useState<UserAccount>(DEFAULT_ACCOUNT);
  const [searchOpen, setSearchOpen] = useState(false);
  const [extra, setExtra] = useState<GenreCatalogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [exhausted, setExhausted] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => { const frame = requestAnimationFrame(() => setAccount(getActiveAccount())); return () => cancelAnimationFrame(frame); }, []);

  const shown = [...items, ...extra];

  async function loadMore() {
    setLoading(true); setMessage(null);
    try {
      const response = await fetch(`/api/v1/metadata/tvdb/browse?genre=${genre.slug}&mediaType=${mediaType}&offset=${shown.length}&limit=${pageSize}`);
      const payload = await response.json() as { data?: GenreCatalogItem[]; detail?: string };
      if (!response.ok) throw new Error(payload.detail || "This category could not be loaded.");
      const seen = new Set(shown.map(cardKey));
      const fresh = (payload.data ?? []).filter((item) => !seen.has(cardKey(item)));
      if (!fresh.length) setExhausted(true); else setExtra((current) => [...current, ...fresh]);
    } catch (error) { setMessage(error instanceof Error ? error.message : "This category could not be loaded."); }
    finally { setLoading(false); }
  }

  return <main data-mobile-browse className={styles.browsePage}>
    <CatalogHeader section="browse" account={account} onSearch={() => setSearchOpen(true)} searchDisabled={!configured} />
    <section className={styles.browseHead}>
      <p className={styles.eyebrow}>Browse by category</p>
      <h1>{genre.name}</h1>
      <p className={styles.browseLead}>{configured ? `The most popular ${label(mediaType)} TheTVDB lists under ${genre.name}.` : "Connect TheTVDB to browse categories."}</p>
    </section>
    <nav className={styles.chipRow} aria-label="Categories">
      {genres.map((option) => <a key={option.slug} className={option.slug === genre.slug ? styles.chipActive : styles.chip} href={`/browse?genre=${option.slug}${mediaType === "all" ? "" : `&type=${mediaType}`}`} aria-current={option.slug === genre.slug ? "page" : undefined}>{option.name}</a>)}
    </nav>
    <nav className={styles.chipRow} aria-label="Filter by type">
      {FILTERS.map((option) => <a key={option.value} className={option.value === mediaType ? styles.chipActive : styles.chip} href={`/browse?genre=${genre.slug}${option.value === "all" ? "" : `&type=${option.value}`}`} aria-current={option.value === mediaType ? "page" : undefined}>{option.label}</a>)}
    </nav>
    <div className={styles.browseBody}>
      {!configured ? <p className={styles.searchMessage}>TheTVDB is not configured on this server yet.</p>
        : unavailable ? <p className={styles.searchMessage}>TheTVDB could not be reached. Try reloading in a moment.</p>
        : shown.length ? <CardGrid items={shown} /> : <p className={styles.searchMessage}>No {label(mediaType)} are listed under {genre.name} yet.</p>}
      {message ? <p className={styles.searchMessage}>{message}</p> : null}
      {shown.length && !exhausted ? <button className={styles.loadMore} type="button" onClick={loadMore} disabled={loading}>{loading ? "Loading…" : "Load more"}</button> : null}
      {exhausted ? <p className={styles.browseEnd}>That is every {genre.name} title TheTVDB lists.</p> : null}
    </div>
    <footer className={styles.footer}><strong>NOVI</strong><span>Real catalog data from TheTVDB</span><span>Browsing as {account.displayName}</span></footer>
    {searchOpen ? <CatalogSearch scope={mediaType} onClose={() => setSearchOpen(false)} /> : null}
  </main>;
}

function label(mediaType: MediaFilter) { return mediaType === "series" ? "TV shows" : mediaType === "movie" ? "movies" : "titles"; }
