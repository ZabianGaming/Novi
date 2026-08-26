"use client";

import { useEffect, useState } from "react";
import type { WatchlistMediaType } from "@/modules/watchlist/store";

export interface WatchlistButtonItem { mediaType: WatchlistMediaType; mediaId: string; title: string; imageUrl: string | null; year: string | null; metadata?: Record<string, unknown> }

export function WatchlistButton({ item, className }: { item: WatchlistButtonItem; className: string }) {
  const [starred, setStarred] = useState(false); const [busy, setBusy] = useState(false);
  useEffect(() => { let cancelled = false; void fetch(`/api/v1/watchlist?mediaType=${item.mediaType}`, { cache: "no-store" }).then((response) => response.json()).then((value) => { const payload = value as { items?: Array<{ mediaId: string }> }; if (!cancelled) setStarred(Boolean(payload.items?.some((entry) => entry.mediaId === item.mediaId))); }).catch(() => undefined); return () => { cancelled = true; }; }, [item.mediaId, item.mediaType]);
  async function toggle() { if (busy) return; const next = !starred; setBusy(true); setStarred(next); const response = await fetch("/api/v1/watchlist", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...item, metadata: item.metadata ?? {}, starred: next }) }); if (!response.ok) setStarred(!next); setBusy(false); }
  return <button className={className} type="button" aria-pressed={starred} aria-label={starred ? `Remove ${item.title} from watchlist` : `Add ${item.title} to watchlist`} title={starred ? "Remove from watchlist" : "Add to watchlist"} disabled={busy} onClick={() => void toggle()}><span aria-hidden="true">{starred ? "★" : "☆"}</span> {starred ? "In watchlist" : "Add to watchlist"}</button>;
}
