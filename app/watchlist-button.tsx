"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { WatchlistMediaType } from "@/modules/watchlist/store";
import { WatchlistBookmarkIcon } from "./mobile-icon";

export interface WatchlistButtonItem { mediaType: WatchlistMediaType; mediaId: string; title: string; imageUrl: string | null; year: string | null; metadata?: Record<string, unknown> }

const lookups = new Map<string, Promise<Array<{ mediaId: string }>>>();
function watchlistItems(mediaType: WatchlistMediaType) {
  if (!lookups.has(mediaType)) lookups.set(mediaType, fetch(`/api/v1/watchlist?mediaType=${mediaType}`, { cache: "no-store" }).then(async (response) => {
    if (!response.ok) throw new Error("Watchlist unavailable");
    const value = await response.json() as { items?: Array<{ mediaId: string }> };
    return value.items || [];
  }).finally(() => lookups.delete(mediaType)));
  return lookups.get(mediaType)!;
}

export function WatchlistButton({ item, className, iconOnly = false, menuItem = false, iconStyle = "star", leadingIcon, showError = false }: { item: WatchlistButtonItem; className: string; iconOnly?: boolean; menuItem?: boolean; iconStyle?: "star" | "bookmark"; leadingIcon?: ReactNode; showError?: boolean }) {
  const [starred, setStarred] = useState(false); const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const touched = useRef(false);
  useEffect(() => {
    let cancelled = false;
    touched.current = false;
    void watchlistItems(item.mediaType).then((items) => { if (!cancelled && !touched.current) setStarred(items.some((entry) => entry.mediaId === item.mediaId)); }).catch(() => {if (!cancelled && !touched.current && showError) setError('Could not load Watchlist status. Refresh to try again.');});
    function changed(event: Event) { const value = (event as CustomEvent).detail; if (value.mediaType === item.mediaType && value.mediaId === item.mediaId) { touched.current = true; setStarred(value.starred); } }
    window.addEventListener("novi:watchlist-changed", changed);
    return () => { cancelled = true; window.removeEventListener("novi:watchlist-changed", changed); };
  }, [item.mediaId, item.mediaType, showError]);
  async function toggle() {
    if (busy) return; touched.current = true; const next = !starred; setBusy(true); setStarred(next); setError("");
    try {
      const response = await fetch("/api/v1/watchlist", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...item, metadata: item.metadata ?? {}, starred: next }) });
      if (!response.ok) throw new Error("Watchlist update failed. Try again.");
      window.dispatchEvent(new CustomEvent("novi:watchlist-changed", { detail: { mediaType: item.mediaType, mediaId: item.mediaId, starred: next } }));
    } catch { setStarred(!next); setError("Watchlist update failed. Try again."); }
    finally { setBusy(false); }
  }
  return <><button data-tv-key="watchlist" data-title-icon={iconStyle === "bookmark" ? "watchlist" : undefined} className={className} type="button" role={menuItem ? "menuitemcheckbox" : undefined} aria-checked={menuItem ? starred : undefined} aria-pressed={menuItem ? undefined : starred} aria-label={starred ? `Remove ${item.title} from watchlist` : `Add ${item.title} to watchlist`} title={error || (starred ? "Remove from watchlist" : "Add to watchlist")} disabled={busy} onClick={() => void toggle()}>{iconOnly ? iconStyle === "bookmark" ? <WatchlistBookmarkIcon saved={starred} /> : <svg viewBox="0 0 24 24" aria-hidden="true" fill={starred ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="m12 3 2.8 5.7 6.3.9-4.5 4.4 1 6.2-5.6-3-5.6 3 1-6.2L2.9 9.6l6.3-.9Z" /></svg> : <>{leadingIcon || <span aria-hidden="true">{starred ? "★" : "☆"}</span>} {starred ? menuItem ? "Remove from watchlist" : "In watchlist" : "Add to watchlist"}</>}</button>{error ? showError ? <p role="alert">{error}</p> : <span role="alert" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)" }}>{error}</span> : null}</>;
}
