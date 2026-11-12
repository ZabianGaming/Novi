"use client";
/* eslint-disable @next/next/no-html-link-for-pages */

import { usePathname, useSearchParams } from "next/navigation";
import { useSyncExternalStore } from "react";
import { MobileBottomNav, type CatalogSection } from "./catalog-header";
import { NoviWordmark } from "./novi-mark";
import browser from "./content-browser.module.css";
import shell from "./mobile-shell.module.css";
import styles from "./page-skeleton.module.css";
import { readTitlePreview, subscribeTitlePreview } from "./title-preview";

/**
 * Placeholders streamed while a page's server data loads (route loading.tsx
 * files). They mirror each page's layout so content fills in without jumps.
 */
function Bone({ className = "" }: { className?: string }) {
  return <span className={`${styles.bone} ${className}`} aria-hidden="true" />;
}

function SkeletonHeader() {
  return <header data-catalog-header className={`${browser.header} ${shell.header} ${styles.header}`}>
    <a className={browser.brand} href="/" aria-label="Novi home"><NoviWordmark size={31} id="novi-skeleton-header" /></a>
    <span className={styles.headerLinks} aria-hidden="true">{[1, 2, 3, 4, 5].map((key) => <Bone key={key} className={styles.headerLink} />)}</span>
    <span className={styles.headerActions} aria-hidden="true"><Bone className={styles.circle} /><Bone className={styles.circle} /></span>
  </header>;
}

function Status({ label }: { label: string }) {
  return <span className={styles.visuallyHidden} role="status">{label}</span>;
}

function Rail({ landscape }: { landscape: boolean }) {
  return <section className={styles.rail} aria-hidden="true">
    <Bone className={styles.railHeading} />
    <div className={landscape ? styles.landscapeCards : styles.posterCards}>{Array.from({ length: 6 }, (_, index) => <div className={styles.card} key={index}><Bone className={styles.cardImage} /><Bone className={styles.cardLine} /></div>)}</div>
  </section>;
}

export function CatalogSkeleton() {
  const tab = useSearchParams()?.get("tab");
  const section: CatalogSection = tab === "series" || tab === "movie" ? tab : "home";
  return <div className={styles.page} aria-busy="true" data-page-skeleton="catalog">
    <Status label={section === "series" ? "Loading TV shows…" : section === "movie" ? "Loading movies…" : "Loading home…"} />
    <SkeletonHeader />
    <Bone className={styles.featured} />
    <Rail landscape={section === "home"} />
    <Rail landscape={section === "home"} />
    <Rail landscape={section === "home"} />
    <MobileBottomNav section={section} />
  </div>;
}

export function TitleSkeleton() {
  const pathname = usePathname();
  const mediaType = pathname?.split("/")[2];
  const section: CatalogSection = mediaType === "movie" ? "movie" : "series";
  // The tapped card's name and artwork, when it was opened from a card.
  const preview = useSyncExternalStore(subscribeTitlePreview, () => readTitlePreview(pathname), () => null);
  const image = preview?.imageUrl ? `url("${preview.imageUrl.replace(/["\\]/g, "")}")` : undefined;
  return <div className={`${styles.page} ${styles.title}`} aria-busy="true" data-page-skeleton="title">
    <Status label="Loading title…" />
    <SkeletonHeader />
    <div className={styles.titleBar} aria-hidden="true"><Bone className={styles.back} /></div>
    <section className={styles.hero} aria-hidden="true">
      {image ? <span className={`${styles.backdrop} ${styles.backdropImage}`} style={{ backgroundImage: image }} aria-hidden="true" /> : <Bone className={styles.backdrop} />}
      <div className={styles.heroContent}>
        {preview?.imageUrl ? <img className={`${styles.poster} ${styles.posterImage}`} src={preview.imageUrl} alt="" /> : <Bone className={styles.poster} />}
        <div className={styles.copy}>
          {preview ? <><p className={styles.previewName}>{preview.name}</p><p className={styles.previewMeta}>{[preview.year, preview.mediaType === "series" ? "TV series" : "Movie"].filter(Boolean).join(" · ")}</p></> : <><Bone className={styles.heading} /><Bone className={styles.meta} /></>}
          <div className={styles.chips}><Bone className={styles.chip} /><Bone className={styles.chip} /><Bone className={styles.chip} /></div>
          <div className={styles.overview}><Bone className={styles.line} /><Bone className={styles.line} /><Bone className={`${styles.line} ${styles.short}`} /></div>
          <div className={styles.actions}><Bone className={styles.primary} /><Bone className={styles.secondary} /></div>
        </div>
      </div>
    </section>
    <section className={styles.episodes} aria-hidden="true">
      <Bone className={styles.railHeading} />
      {Array.from({ length: 4 }, (_, index) => <div className={styles.episode} key={index}><Bone className={styles.thumbnail} /><div><Bone className={styles.episodeTitle} /><Bone className={styles.line} /><Bone className={`${styles.line} ${styles.short}`} /></div></div>)}
    </section>
    <MobileBottomNav section={section} />
  </div>;
}

/** Rows shown in client-loaded lists (Watchlist, Playlists) until data arrives. */
export function ListSkeleton({ label, rows = 6 }: { label: string; rows?: number }) {
  return <div className={styles.list} aria-busy="true" data-page-skeleton="list">
    <Status label={label} />
    {Array.from({ length: rows }, (_, index) => <div className={styles.listRow} key={index} aria-hidden="true"><Bone className={styles.listThumb} /><div><Bone className={styles.episodeTitle} /><Bone className={`${styles.line} ${styles.short}`} /></div></div>)}
  </div>;
}
