/* eslint-disable @next/next/no-img-element -- Direct TVDB artwork; no image optimizer service on the TV client. */
import type { ReactNode } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import { tvTitleHref, type TvView } from "./interface-model";
import styles from "./interface.module.css";

const links: [TvView, string][] = [["home", "Home"], ["movie", "Movies"], ["series", "Shows"], ["watchlist", "Watchlist"], ["search", "Search"], ["settings", "Settings"]];
export function TvShell({ active, children }: { active: TvView; children: ReactNode }) {
  return <div className={styles.shell} data-tv-interface="">
    <header className={styles.header}><a className={styles.brand} href="/tv" aria-label="Novi TV home">NOVI</a><nav aria-label="TV navigation">{links.map(([view, label]) => <a key={view} href={view === "home" ? "/tv" : `/tv?view=${view}`} aria-current={active === view ? "page" : undefined}>{label}</a>)}</nav></header>
    <main className={styles.content}>{children}</main>
  </div>;
}
export type TvCardItem = Pick<CatalogItem, "tvdbId" | "mediaType" | "name" | "imageUrl" | "year">;
export function TvCard({ item, detail, progress, href }: { item: TvCardItem; detail?: string; progress?: number | null; href?: string }) {
  return <a className={styles.card} href={href || tvTitleHref(item)}>
    <div className={styles.poster}>{item.imageUrl ? <img src={item.imageUrl} alt="" loading="lazy" /> : <span>{item.name.slice(0, 1)}</span>}{progress != null ? <span className={styles.progress} role="img" aria-label={`${progress}% watched`}><span style={{ width: `${Math.max(0, Math.min(100, progress))}%` }} /></span> : null}</div>
    <strong>{item.name}</strong><small>{detail || [item.year, item.mediaType === "movie" ? "Movie" : "Series"].filter(Boolean).join(" · ")}</small>
  </a>;
}
export function TvRail({ title, children }: { title: string; children: ReactNode }) {
  return <section className={styles.section} aria-label={title}><h2>{title}</h2><div className={styles.rail}>{children}</div></section>;
}
