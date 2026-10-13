"use client";
import type { CatalogItem } from "@/modules/tvdb/client";
import { WatchlistButton } from "./watchlist-button";
import { PlaylistButton } from "./playlists/playlist-button";
import styles from "./card-quick-actions.module.css";

export function CardQuickActions({ item, inline = false }: { item: CatalogItem; inline?: boolean }) {
  const title = { mediaType: item.mediaType, mediaId: String(item.tvdbId), title: item.name, imageUrl: item.imageUrl, year: item.year, overview: item.overview };
  return <div className={`${styles.actions} ${inline ? styles.inline : ""}`}>
    <WatchlistButton iconOnly className={styles.button} item={{ ...title, metadata: { releaseDate: item.releaseDate, overview: item.overview } }} />
    <PlaylistButton iconOnly className={styles.button} item={title} />
  </div>;
}
