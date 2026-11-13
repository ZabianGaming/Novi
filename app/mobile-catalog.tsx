"use client";
import { useState } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import { MobileIcon } from "./mobile-icon";
import styles from "./mobile.module.css";
import { mobileCatalogItems } from "./mobile-catalog-data";
import { CardQuickActions } from "./card-quick-actions";
import quick from "./card-quick-actions.module.css";
import { AppLink } from "./app-link";

export function MobileCatalog({ view, popular, recent }: { view: "movie" | "series"; popular: CatalogItem[]; recent: CatalogItem[] }) {
  const [filter, setFilter] = useState("all");
  const shown = mobileCatalogItems(popular, recent, filter);
  return <section className={styles.catalog} aria-label={view === "series" ? "Browse TV shows" : "Browse movies"}>
    <h1 className={styles.visuallyHidden}>{view === "series" ? "TV Shows" : "Movies"}</h1>
    <nav className={styles.tabs} aria-label="Mobile catalog"><AppLink href="/?tab=series" aria-current={view === "series" ? "page" : undefined}>TV Shows</AppLink><AppLink href="/?tab=movie" aria-current={view === "movie" ? "page" : undefined}>Movies</AppLink><AppLink href="/browse">Browse All</AppLink></nav>
    <div className={styles.filters} aria-label="Sort catalog">{[["all","All"],["recent","New releases"],["popular","Popular"],["az","A–Z"]].map(([value,label]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}</div>
    <div className={view === "movie" ? styles.grid : styles.list}>{shown.map((item) => <article key={item.tvdbId} className={view === "movie" ? quick.mobileCard : styles.item}><AppLink className={view === "movie" ? styles.tile : quick.rowLink} href={`/title/${item.mediaType}/${item.tvdbId}`} preview={{ name: item.name, imageUrl: item.imageUrl, year: item.year || null, mediaType: item.mediaType }}>
      <div className={view === "movie" ? styles.poster : styles.thumbnail}>{item.imageUrl ? <img src={item.imageUrl} alt="" loading="lazy" /> : <MobileIcon name={view === "series" ? "list" : "play"} />}</div>
      {view === "movie" ? <><strong>{item.name}</strong><small>{item.year || "Year unknown"}</small></> : <><div className={styles.itemCopy}><strong>{item.name}</strong><small>{item.year || "Year unknown"} · TV series</small></div><MobileIcon name="chevron" /></>}
    </AppLink><CardQuickActions item={item} inline={view === "series"} /></article>)}</div>
    {!shown.length ? <p className={styles.message}>No titles in this view yet.</p> : null}
  </section>;
}
