import Link from "next/link";
import type { ReactNode } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import { tvTitleHref, type TvView } from "./interface-model";
import styles from "./interface.module.css";
import foundation from "./foundation.module.css";
import { TvIcon, type TvIconName } from "./icons";
import { TvArtwork } from "./artwork";

const links: [TvView, string][] = [["home", "Home"], ["series", "Shows"], ["movie", "Movies"], ["watchlist", "Watchlist"], ["search", "Search"], ["settings", "Settings"]];
const icons: Record<TvView, TvIconName> = { home: "home", movie: "movies", series: "shows", watchlist: "list", search: "search", settings: "settings" };
export function TvShell({ active, children }: { active?: TvView; children: ReactNode }) {
  return <div className={`${styles.shell} ${foundation.theme}`} data-tv-interface="">
    <header className={styles.header}><Link prefetch={false} className={styles.brand} href="/tv" aria-label="Novi TV home">NOVI</Link><nav aria-label="TV navigation" data-tv-region="navigation">{links.map(([view, label]) => <Link prefetch={false} className={foundation.navItem} data-tv-key={view} key={view} href={view === "home" ? "/tv" : `/tv?view=${view}`} aria-current={active === view ? "page" : undefined}><span className={foundation.navIcon}><TvIcon name={icons[view]} /></span>{label}</Link>)}</nav></header>
    <main className={styles.content}>{children}</main>
  </div>;
}
export type TvCardItem = Pick<CatalogItem, "tvdbId" | "mediaType" | "name" | "imageUrl" | "year">;
export function TvCard({ item, detail, progress, href, onFocus, onPointerEnter, entry }: { item: TvCardItem; detail?: string; progress?: number | null; href?: string; onFocus?: () => void; onPointerEnter?: () => void; entry?:boolean }) {
  return <Link prefetch={false} className={styles.card} data-tv-key={`${item.mediaType}:${item.tvdbId}`} data-tv-entry={entry ? "" : undefined} href={href || tvTitleHref(item)} onFocus={onFocus} onPointerEnter={onPointerEnter}>
    <div className={styles.poster}><TvArtwork src={item.imageUrl} name={item.name} />{progress != null ? <span className={styles.progress} role="img" aria-label={`${progress}% watched`}><span style={{ width: `${Math.max(0, Math.min(100, progress))}%` }} /></span> : null}</div>
    <strong>{item.name}</strong><small>{detail || [item.year, item.mediaType === "movie" ? "Movie" : "Series"].filter(Boolean).join(" · ")}</small>
  </Link>;
}
export function TvRail({ title, children }: { title: string; children: ReactNode }) {
  return <section className={styles.section} aria-label={title}><h2>{title}</h2><div className={styles.rail} data-tv-region={`rail:${title}`}>{children}</div></section>;
}
