"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { UserAccount } from "@/modules/accounts/model";
import type { ViewingRecord } from "@/modules/playback/viewing-history";
import { CatalogHeader } from "../../catalog-header";
import { MobileIcon } from "../../mobile-icon";
import styles from "../../mobile.module.css";
export function WatchHistoryView({ account }: { account: UserAccount }) {
  return <HistoryPage key={account.id} account={account} />;
}
function HistoryPage({ account }: { account: UserAccount }) {
  const [items, setItems] = useState<ViewingRecord[]>([]), [cursor, setCursor] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false), [loading, setLoading] = useState(false), [error, setError] = useState<string | null>(null);
  const [failedCursor, setFailedCursor] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async (next: string | null = null) => {
    request.current?.abort(); const controller = new AbortController(); request.current = controller;
    setLoading(true); setError(null);
    try {
      const query = new URLSearchParams({ expectedUserId: account.id, limit: "50" }); if (next) query.set("cursor", next);
      const response = await fetch(`/api/v1/viewing-history?${query}`, { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error(response.status === 409 ? "The account changed. Refresh this page." : "Viewing history could not be loaded. Try again.");
      const data = await response.json() as { userId: string; items: ViewingRecord[]; nextCursor: string | null };
      if (data.userId !== account.id || !Array.isArray(data.items)) throw new Error("Viewing history could not be loaded.");
      if (controller.signal.aborted) return;
      setItems(previous => [...new Map([...(next ? previous : []), ...data.items].map(item => [item.viewingId,item])).values()]);
      setCursor(data.nextCursor); setLoaded(true);
    } catch (failure) { if (!controller.signal.aborted) { setFailedCursor(next); setError(failure instanceof Error && failure.message === "The account changed. Refresh this page." ? failure.message : "Viewing history could not be loaded. Try again."); setLoaded(true); } }
    finally { if (!controller.signal.aborted) setLoading(false); }
  }, [account.id]);
  useEffect(() => { const frame = requestAnimationFrame(() => { setItems([]); setCursor(null); setLoaded(false); void load(); }); return () => { cancelAnimationFrame(frame); request.current?.abort(); }; }, [load]);
  return <main className={styles.page}>
    <CatalogHeader section="account" account={account} mobileTitle="Watch History" /><h1 className={styles.desktopOnly}>Watch History</h1>
    <div className={styles.historyStatus}><span>{items.length ? `${items.length} viewing records loaded` : "Viewing history"}</span><button disabled={loading} onClick={() => void load()}>Refresh history</button></div>
    {error && <p className={styles.message} role="alert">{error} <button className={styles.secondary} disabled={loading} onClick={() => void load(failedCursor)}>Retry</button></p>}
    {!loaded ? <p className={styles.message}>Loading history…</p> : !items.length && !error ? <p className={styles.message}>Your viewing history will appear after playback or marking a title watched.</p> :
      <div className={styles.list}>{items.map(item => <a className={styles.item} key={item.viewingId} href={item.mediaType === "book" ? `/books/${item.mediaId}` : `/title/${item.mediaType}/${item.mediaId}${item.mediaType === "series" ? `?season=${item.metadata.seasonNumber}&episode=${item.metadata.episodeNumber}#episode-s${item.metadata.seasonNumber}-e${item.metadata.episodeNumber}` : ""}`}>
        <div className={styles.thumbnail}><MobileIcon name="play" /></div><div className={styles.itemCopy} style={{flex:1}}><strong>{item.metadata.name}</strong><small>{item.mediaType === "series" ? `S${item.metadata.seasonNumber} E${item.metadata.episodeNumber} · ` : ""}{item.origin === "manual" ? "Marked watched" : item.completed ? "Watched" : "Partial viewing"}</small><small><time dateTime={item.lastObservedAt}>{new Date(item.lastObservedAt).toLocaleString(undefined,{timeZone:"America/New_York",timeZoneName:"short"})}</time></small></div><MobileIcon name="chevron" />
      </a>)}</div>}
    {cursor && <button className={styles.secondary} disabled={loading} onClick={() => void load(cursor)}>{loading ? "Loading older history…" : "Load older history"}</button>}
  </main>;
}
