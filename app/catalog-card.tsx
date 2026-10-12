"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import styles from "./content-browser.module.css";
import { releaseLabel } from "@/modules/tvdb/release";

export interface CardItem extends CatalogItem {
  rank?: number;
  movement?: "new" | "up" | "down" | "steady";
  delta?: number;
  reason?: string;
}

export function titleHref(item: Pick<CatalogItem, "mediaType" | "tvdbId">) { return `/title/${item.mediaType}/${item.tvdbId}`; }
export function cardKey(item: Pick<CatalogItem, "mediaType" | "tvdbId">) { return `${item.mediaType}:${item.tvdbId}`; }

export function CardRail({ items, label = "titles" }: { items: CardItem[]; label?: string }) {
  const rail = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: false });
  const updateEdges = useCallback(() => {
    const element = rail.current;
    if (!element) return;
    setEdges({ start: element.scrollLeft <= 2, end: element.scrollLeft + element.clientWidth >= element.scrollWidth - 2 });
  }, []);

  useEffect(() => {
    const frame = requestAnimationFrame(updateEdges);
    const observer = new ResizeObserver(updateEdges);
    if (rail.current) observer.observe(rail.current);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); };
  }, [items, updateEdges]);

  function scroll(direction: -1 | 1) {
    const element = rail.current;
    if (!element) return;
    element.scrollBy({ left: direction * Math.max(280, element.clientWidth * .82), behavior: "smooth" });
  }

  return <div data-rail-shell className={styles.railShell}>
    <button className={`${styles.railButton} ${styles.railPrevious}`} type="button" aria-label={`Scroll ${label} left`} disabled={edges.start} onClick={() => scroll(-1)}><span aria-hidden="true">‹</span></button>
    <div data-media-rail className={styles.cardRail} ref={rail} onScroll={updateEdges} aria-label={label}>{items.map((item) => <ContentCard item={item} key={cardKey(item)} />)}</div>
    <button className={`${styles.railButton} ${styles.railNext}`} type="button" aria-label={`Scroll ${label} right`} disabled={edges.end} onClick={() => scroll(1)}><span aria-hidden="true">›</span></button>
  </div>;
}

export function CardGrid({ items }: { items: CardItem[] }) {
  return <div data-media-grid className={styles.cardGrid}>{items.map((item) => <ContentCard item={item} key={cardKey(item)} />)}</div>;
}

export function ContentCard({ item }: { item: CardItem }) {
  return <article data-mobile-card className={styles.card}>
    <a href={titleHref(item)} aria-label={`View details for ${item.name}`}>
      <div className={styles.poster}>
        {item.imageUrl ? <img src={item.imageUrl} alt="" loading="lazy" /> : <span>{item.name.slice(0, 1)}</span>}
        {item.rank ? <span className={styles.rankBadge}><b>{item.rank}</b><Movement movement={item.movement} delta={item.delta} /></span> : null}
        <span data-card-type className={styles.cardType}>{item.mediaType === "series" ? "Series" : "Movie"}</span>
      </div>
      <div className={styles.cardBody}>
        <h3>{item.name}</h3>
        <div data-card-meta className={styles.cardMeta}><span data-card-date>{releaseLabel(item.releaseDate) || item.year || "—"}</span><span data-card-year>{item.year || "Year unknown"}</span><span data-card-provider>TVDB</span></div>
        {item.reason ? <p className={styles.cardReason}>{item.reason}</p> : item.overview ? <p>{item.overview}</p> : <p>Open for full title details and availability.</p>}
        <span className={styles.cardLink}>Details, request &amp; watch <b aria-hidden="true">›</b></span>
      </div>
    </a>
  </article>;
}

function Movement({ movement, delta = 0 }: { movement?: CardItem["movement"]; delta?: number }) {
  if (!movement) return null;
  if (movement === "new") return <i className={styles.movementNew} title="New on the chart this week">NEW</i>;
  if (movement === "steady") return <i className={styles.movementSteady} title="Holding its place this week">—</i>;
  const up = movement === "up";
  return <i className={up ? styles.movementUp : styles.movementDown} title={`${up ? "Up" : "Down"} ${Math.abs(delta)} since last week`}>{up ? "▲" : "▼"}{Math.abs(delta)}</i>;
}
