"use client";

import { useEffect, useRef, useState } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import type { RequestTarget } from "./acquisition-client";
import { CardQuickActions } from "./card-quick-actions";
import { loadHomeArtwork, readHomeArtwork, subscribeHomeArtwork, type HomeArtwork } from "./home-artwork-client";
import styles from "./home-rows.module.css";
import { AppLink } from "./app-link";

export function HomeMediaCard({ item, href, detail, progress, target }: {
  item: CatalogItem; href?: string; detail?: string; progress?: number | null; target?: RequestTarget;
}) {
  const card = useRef<HTMLElement>(null);
  const [artwork, setArtwork] = useState<{ key: string; value: HomeArtwork } | null>(null);
  const [broken, setBroken] = useState<string[]>([]);
  const [loaded, setLoaded] = useState<string[]>([]);
  const key = `${item.mediaType}:${item.tvdbId}`;
  const art = artwork?.key === key ? artwork.value : null;
  const image = [art?.imageUrl, art?.fallbackImageUrl, item.imageUrl].find(url => url && !broken.includes(url)) || null;
  const thumbnail = image === art?.imageUrl && art?.thumbnailUrl && !broken.includes(art.thumbnailUrl) ? art.thumbnailUrl : null;
  const landscape = Boolean(art && (image === art.imageUrl || image === art.fallbackImageUrl));
  const brandedCandidate = Boolean(art?.includesTitle && image === art.imageUrl);
  const logo = landscape && !brandedCandidate && art?.logoUrl && !broken.includes(art.logoUrl) ? art.logoUrl : null;
  const logoReady = Boolean(logo && loaded.includes(logo) && image && loaded.includes(image));
  const failed = (url: string) => setBroken(current => current.includes(url) ? current : [...current, url]);
  const ready = (url: string) => setLoaded(current => current.includes(url) ? current : [...current, url]);

  useEffect(() => {
    let disposed = false;
    const apply = (value: HomeArtwork | null) => { if (!disposed) setArtwork(value ? { key, value } : null); };
    const unsubscribe = subscribeHomeArtwork(item.mediaType, item.tvdbId, apply);
    apply(readHomeArtwork(item.mediaType, item.tvdbId));
    const load = (priority: "visible" | "prefetch") => { void loadHomeArtwork(item.mediaType, item.tvdbId, priority).then(apply); };
    if (!card.current || typeof IntersectionObserver === "undefined") { load("visible"); return () => { disposed = true; unsubscribe?.(); }; }
    const visible = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { visible.disconnect(); load("visible"); }
    });
    const nearby = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { nearby.disconnect(); load("prefetch"); }
    }, { rootMargin: "160px" });
    visible.observe(card.current);
    nearby.observe(card.current);
    return () => { disposed = true; visible.disconnect(); nearby.disconnect(); unsubscribe?.(); };
  }, [item.mediaType, item.tvdbId, key]);

  const type = item.mediaType === "series" ? "TV Show" : "Movie";
  const summary = [type, detail || item.year].filter(Boolean).join(" · ");
  return <article ref={card} data-home-media-card data-has-progress={progress != null ? "" : undefined} className={styles.card}>
    <AppLink href={href || `/title/${item.mediaType}/${item.tvdbId}`} preview={{ name: item.name, imageUrl: item.imageUrl, year: item.year || null, mediaType: item.mediaType }} aria-label={`View details for ${item.name}: ${summary}`}>
      <div className={styles.artwork}>
        {image ? <picture key={image}>
          {thumbnail ? <source media="(max-width: 720px)" srcSet={thumbnail} /> : null}
          <img src={image} alt="" loading="lazy" decoding="async" className={landscape ? styles.landscape : styles.posterFallback} onLoad={() => ready(image)} onError={event => failed(thumbnail && event.currentTarget.currentSrc === thumbnail ? thumbnail : image)} />
        </picture> : null}
        {logo ? <img key={logo} src={logo} alt="" loading="lazy" decoding="async" className={styles.titleLogo} data-ready={logoReady} onLoad={() => ready(logo)} onError={() => failed(logo)} /> : null}
      </div>
      <div data-home-card-details className={styles.details}><div className={styles.detailsText}><h3 title={item.name}>{item.name}</h3><p title={summary}>{summary}</p></div>
        {progress != null ? <div className={styles.progress} role="progressbar" aria-label={`${item.name}: watched`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}><span style={{ width: `${progress}%` }} /></div> : null}
      </div>
    </AppLink>
    <CardQuickActions item={item} target={target} />
  </article>;
}
