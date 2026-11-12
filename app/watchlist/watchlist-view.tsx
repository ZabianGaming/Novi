"use client";
import { useEffect, useState } from "react";
import type { UserAccount } from "@/modules/accounts/model";
import type { WatchlistItem } from "@/modules/watchlist/store";
import { CatalogHeader } from "../catalog-header";
import { ListSkeleton } from "../page-skeleton";
import { MobileIcon, WatchlistBookmarkIcon } from "../mobile-icon";
import styles from "../mobile.module.css";
import { AppLink } from "../app-link";

export function WatchlistView({ account }: { account: UserAccount }) {
  const [items, setItems] = useState<WatchlistItem[]>([]); const [filter, setFilter] = useState("all"); const [loading, setLoading] = useState(true); const [error, setError] = useState(""); const [busy, setBusy] = useState("");
  useEffect(() => { const controller = new AbortController(); void fetch("/api/v1/watchlist", { signal: controller.signal, cache: "no-store" }).then(async (response) => { if (!response.ok) throw new Error("Could not load your watchlist."); return response.json() as Promise<{ items?: WatchlistItem[] }>; }).then((value) => { setItems(value.items || []); setLoading(false); }).catch((failure) => { if (!controller.signal.aborted) { setError(failure.message); setLoading(false); } }); return () => controller.abort(); }, []);
  async function remove(item: WatchlistItem) {
    const key = `${item.mediaType}:${item.mediaId}`; if (busy) return; setBusy(key); setError("");
    try { const response = await fetch("/api/v1/watchlist", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...item, starred: false }) }); if (!response.ok) throw new Error("Could not update your watchlist."); setItems((current) => current.filter((entry) => `${entry.mediaType}:${entry.mediaId}` !== key)); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Could not update your watchlist."); } finally { setBusy(""); }
  }
  const shown = filter === "all" ? items : items.filter((item) => item.mediaType === filter);
  return <main className={styles.page}><CatalogHeader section="watchlist" account={account} mobileTitle="My Watchlist" /><h1 className={styles.desktopOnly}>My Watchlist</h1>
    <div className={styles.tabs} aria-label="Watchlist type">{[["all","All"],["series","TV Shows"],["movie","Movies"],["book","Books"]].map(([value,label]) => <button key={value} type="button" aria-current={filter === value ? "page" : undefined} onClick={() => setFilter(value)}>{label}</button>)}</div>
    {error ? <p className={styles.message} role="alert">{error}</p> : null}
    {loading ? <ListSkeleton label="Loading watchlist…" /> : !shown.length ? <p className={styles.message}>Save a title with Add to watchlist and find it here.</p> : <div className={styles.list}>{shown.map((item) => <article className={styles.item} key={`${item.mediaType}:${item.mediaId}`}>
      <AppLink className={styles.itemLink} href={item.mediaType === "book" ? `/books/${encodeURIComponent(item.mediaId)}` : `/title/${item.mediaType}/${encodeURIComponent(item.mediaId)}`} preview={item.mediaType === "book" ? undefined : { name: item.title, imageUrl: item.imageUrl, year: item.year || null, mediaType: item.mediaType }}><div className={styles.thumbnail}>{item.imageUrl ? <img src={item.imageUrl} alt="" loading="lazy" /> : <MobileIcon name={item.mediaType === "book" ? "book" : "play"} />}</div><div className={styles.itemCopy}><strong>{item.title}</strong><small>{item.year || "Year unknown"} · {item.mediaType === "series" ? "TV series" : item.mediaType === "book" ? "Book" : "Movie"}</small></div></AppLink>
      <button className={`${styles.rowAction} ${styles.savedWatchlistAction}`} type="button" aria-label={`Remove ${item.title} from watchlist`} disabled={Boolean(busy)} onClick={() => void remove(item)}><WatchlistBookmarkIcon saved /></button>
    </article>)}</div>}
  </main>;
}
