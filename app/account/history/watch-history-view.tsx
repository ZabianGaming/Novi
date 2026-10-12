"use client";
import { useEffect, useState } from "react";
import type { UserAccount } from "@/modules/accounts/model";
import { readPlaybackHistory, subscribePlaybackHistory, syncPlaybackHistory, type PlaybackHistoryItem } from "../../playback-history";
import { CatalogHeader } from "../../catalog-header";
import { MobileIcon } from "../../mobile-icon";
import styles from "../../mobile.module.css";
export function WatchHistoryView({ account }: { account: UserAccount }) {
  const [items, setItems] = useState<PlaybackHistoryItem[]>([]); const [loaded, setLoaded] = useState(false);
  useEffect(() => { const refresh = () => { setItems(readPlaybackHistory()); setLoaded(true); }; refresh(); void syncPlaybackHistory().then(refresh); return subscribePlaybackHistory(refresh); }, []);
  return <main className={styles.page}><CatalogHeader section="account" account={account} mobileTitle="Watch History" /><h1 className={styles.desktopOnly}>Watch History</h1>{!loaded ? <p className={styles.message}>Loading history…</p> : !items.length ? <p className={styles.message}>Your watched and in-progress titles will appear here.</p> : <div className={styles.list}>{[...items].sort((a,b) => Date.parse(b.watchedAt)-Date.parse(a.watchedAt)).map((item) => <a className={styles.item} key={item.key} href={`/title/${item.mediaType}/${item.tvdbId}${item.mediaType === "series" && item.seasonNumber !== null ? `?season=${item.seasonNumber}&episode=${item.episodeNumber}#episode-s${item.seasonNumber}-e${item.episodeNumber}` : ""}`}><div className={styles.thumbnail}>{item.imageUrl ? <img src={item.imageUrl} alt="" loading="lazy" /> : <MobileIcon name="play" />}</div><div className={styles.itemCopy}><strong>{item.name}</strong><small>{item.mediaType === "series" ? `S${item.seasonNumber} E${item.episodeNumber} · ` : ""}{item.completed ? "Watched" : "In progress"}</small></div><MobileIcon name="chevron" /></a>)}</div>}</main>;
}
