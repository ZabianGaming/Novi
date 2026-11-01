"use client";

import { useEffect, useRef, useState } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import type { RequestTarget } from "./acquisition-client";
import { CardQuickActions } from "./card-quick-actions";
import { loadHomeArtwork, subscribeHomeArtwork, type HomeArtwork } from "./home-artwork-client";
import styles from "./home-rows.module.css";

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
  const landscape = Boolean(art && (image === art.imageUrl || image === art.fallbackImageUrl));
  const brandedCandidate = Boolean(art?.includesTitle && image === art.imageUrl);
  const branded = Boolean(brandedCandidate && image && loaded.includes(image));
  const logo = landscape && !brandedCandidate && art?.logoUrl && !broken.includes(art.logoUrl) ? art.logoUrl : null;
  const titled = branded || Boolean(logo && loaded.includes(logo) && image && loaded.includes(image));
  const failed = (url: string) => setBroken(current => current.includes(url) ? current : [...current, url]);
  const ready = (url: string) => setLoaded(current => current.includes(url) ? current : [...current, url]);

  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    const apply = (value: HomeArtwork | null) => { if (!disposed) setArtwork(value ? { key, value } : null); };
    const load = () => {
      unsubscribe = subscribeHomeArtwork(item.mediaType, item.tvdbId, apply);
      void loadHomeArtwork(item.mediaType, item.tvdbId).then(apply);
    };
    if (!card.current || typeof IntersectionObserver === "undefined") { load(); return () => { disposed = true; unsubscribe?.(); }; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); load(); }
    }, { rootMargin: "160px" });
    observer.observe(card.current);
    return () => { disposed = true; observer.disconnect(); unsubscribe?.(); };
  }, [item.mediaType, item.tvdbId, key]);

  const type = item.mediaType === "series" ? "TV Show" : "Movie";
  const summary = [type, detail || item.year].filter(Boolean).join(" · ");
  return <article ref={card} data-home-media-card data-has-progress={progress != null ? "" : undefined} className={styles.card}>
    <a href={href || `/title/${item.mediaType}/${item.tvdbId}`} aria-label={`View details for ${item.name}: ${summary}`}>
      <div className={styles.artwork}>
        {image ? <img key={image} src={image} alt="" loading="lazy" className={landscape ? styles.landscape : styles.posterFallback} onLoad={() => ready(image)} onError={() => failed(image)} /> : null}
        {logo ? <img key={logo} src={logo} alt="" loading="lazy" className={styles.titleLogo} data-ready={titled} onLoad={() => ready(logo)} onError={() => failed(logo)} /> : null}
        <div className={`${styles.caption} ${titled ? styles.brandedCaption : ""}`}><h3 className={titled ? styles.accessibleTitle : undefined}>{item.name}</h3></div>
      </div>
      <div data-home-card-details className={styles.details}><p>{summary}</p>
        {progress != null ? <div className={styles.progress} role="progressbar" aria-label={`${item.name}: watched`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}><span style={{ width: `${progress}%` }} /></div> : null}
      </div>
    </a>
    <CardQuickActions item={item} target={target} />
  </article>;
}
