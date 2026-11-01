"use client";

import { useEffect, useRef, useState } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import type { RequestTarget } from "./acquisition-client";
import { CardQuickActions } from "./card-quick-actions";
import { loadHomeArtwork } from "./home-artwork-client";
import styles from "./home-rows.module.css";

export function HomeMediaCard({ item, href, detail, progress, target }: {
  item: CatalogItem; href?: string; detail?: string; progress?: number | null; target?: RequestTarget;
}) {
  const card = useRef<HTMLElement>(null);
  const [artwork, setArtwork] = useState<{ key: string; url: string } | null>(null);
  const [broken, setBroken] = useState<string[]>([]);
  const key = `${item.mediaType}:${item.tvdbId}`;
  const backdrop = artwork?.key === key ? artwork.url : null;
  const source = backdrop && !broken.includes(backdrop) ? backdrop : item.imageUrl;
  const image = source && !broken.includes(source) ? source : null;

  useEffect(() => {
    let disposed = false;
    const load = () => { void loadHomeArtwork(item.mediaType, item.tvdbId).then(value => {
      if (!disposed && value) setArtwork({ key, url: value.imageUrl });
    }); };
    if (!card.current || typeof IntersectionObserver === "undefined") { load(); return () => { disposed = true; }; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); load(); }
    }, { rootMargin: "160px" });
    observer.observe(card.current);
    return () => { disposed = true; observer.disconnect(); };
  }, [item.mediaType, item.tvdbId, key]);

  const type = item.mediaType === "series" ? "TV Show" : "Movie";
  const summary = [type, detail || item.year].filter(Boolean).join(" · ");
  return <article ref={card} data-home-media-card className={styles.card}>
    <a href={href || `/title/${item.mediaType}/${item.tvdbId}`} aria-label={`View details for ${item.name}: ${summary}`}>
      <div className={styles.artwork}>
        {image ? <img src={image} alt="" loading="lazy" className={image === backdrop ? styles.landscape : styles.posterFallback} onError={() => setBroken(current => [...current, image])} /> : null}
        <div className={styles.caption}><h3>{item.name}</h3><p>{summary}</p></div>
      </div>
      {progress != null ? <div className={styles.progress} role="progressbar" aria-label={`${item.name}: watched`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}><span style={{ width: `${progress}%` }} /></div> : null}
    </a>
    <CardQuickActions item={item} target={target} />
  </article>;
}
