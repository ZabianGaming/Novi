"use client";
import { useDeploymentCapabilities } from "../deployment-capabilities";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { AudiobookAsset } from "@/modules/audiobooks/store";
import { WatchlistButton } from "../watchlist-button";
import styles from "./books.module.css";

interface Acquisition { id?: string; state: string; detail?: string | null; progress?: number | null }

export function BookActions({ bookId, title, author, authorId, coverUrl, year, initialAssets }: { bookId: string; title: string; author: string; authorId: string | null; coverUrl: string | null; year: string | null; initialAssets: AudiobookAsset[] }) {
  const { localMedia } = useDeploymentCapabilities();
  const [assets, setAssets] = useState(initialAssets); const [acquisition, setAcquisition] = useState<Acquisition | null>(null); const [loaded, setLoaded] = useState(false); const [message, setMessage] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [followed, setFollowed] = useState(false);
  const playable = assets.find((asset) => asset.state === "stored");
  const requested = Boolean(acquisition && acquisition.state !== "missing");
  const active = acquisition?.state === "preparing" || acquisition?.state === "importing" || acquisition?.state === "searching";
  const percent = useMemo(() => requestPercent(acquisition), [acquisition]);
  const loadStatus = useCallback(async () => { if (!localMedia) return; const response = await fetch(`/api/v1/audiobooks/acquisition?bookId=${bookId}`, { cache: "no-store" }); if (!response.ok) { setLoaded(true); return; } const payload = await response.json() as { assets?: AudiobookAsset[]; acquisition?: Acquisition | null; state?: string }; setAssets(payload.assets ?? []); setAcquisition(payload.acquisition ? { ...payload.acquisition, state: payload.state === "available" ? "available" : payload.acquisition.state } : payload.state && payload.state !== "missing" ? { state: payload.state } : null); setLoaded(true); }, [bookId, localMedia]);

  useEffect(() => { const frame = requestAnimationFrame(() => { void loadStatus(); }); return () => cancelAnimationFrame(frame); }, [loadStatus]);
  useEffect(() => { if (!active) return; const timer = window.setInterval(() => { void loadStatus(); }, 4000); return () => window.clearInterval(timer); }, [active, loadStatus]);
  useEffect(() => { if (!authorId) return; void fetch("/api/v1/audiobooks/follows", { cache: "no-store" }).then((response) => response.json()).then((value) => { const payload = value as { items?: Array<{ authorId: string }> }; setFollowed(Boolean(payload.items?.some((item) => item.authorId === authorId))); }).catch(() => undefined); }, [authorId]);

  async function request() { if (busy || requested) return; setBusy(true); setMessage(null); const response = await fetch("/api/v1/audiobooks/acquisition", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ bookId, title, author }) }); const payload = await response.json() as Acquisition & { listenHref?: string }; if (response.ok) { setAcquisition(payload); setMessage(payload.detail || "Audiobook requested."); if (payload.listenHref) window.location.assign(payload.listenHref); } else setMessage(payload.detail || "The audiobook could not be requested."); setBusy(false); }
  async function toggleFollow() { if (!authorId) return; const next = !followed; setFollowed(next); const response = await fetch("/api/v1/audiobooks/follows", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ authorId, authorName: author, followed: next }) }); if (!response.ok) setFollowed(!next); }

  return <><div className={styles.actions}>
    {!localMedia ? <span>Audiobook playback requires a local Novi server.</span> : playable ? <a className={styles.primary} href={`/listen/${bookId}/${playable.id}`}>▶ Listen now</a> : <button className={styles.primary} disabled={!loaded || busy || requested} onClick={() => void request()}>{busy ? "Requesting…" : requested ? requestLabel(acquisition?.state) : "Request audiobook"}</button>}
    <WatchlistButton className={styles.secondary} item={{ mediaType: "book", mediaId: bookId, title, imageUrl: coverUrl, year, metadata: { author, authorId } }} />
    {authorId ? <button className={styles.follow} onClick={() => void toggleFollow()}>{followed ? "✓ Following author" : "+ Follow author"}</button> : null}
  </div>{requested && !playable ? <div className={styles.requestProgress} data-state={acquisition?.state || "preparing"}><div><span>{requestLabel(acquisition?.state)}</span><b>{percent}%</b></div><progress max="100" value={percent}>{percent}%</progress><small>{acquisition?.detail || "Novi is preparing this audiobook. You can safely leave this page."}</small></div> : null}<p className={styles.message} aria-live="polite">{message}</p></>;
}

function requestLabel(state?: string) { if (state === "stored" || state === "available") return "Ready"; if (state === "failed") return "Request failed"; if (state === "importing") return "Importing…"; return "Requested · Preparing…"; }
function requestPercent(acquisition: Acquisition | null) { if (!acquisition) return 0; if (typeof acquisition.progress === "number") return Math.round(Math.max(0, Math.min(1, acquisition.progress)) * 100); if (acquisition.state === "stored" || acquisition.state === "available") return 100; const detail = acquisition.detail?.match(/(\d{1,3})%/)?.[1]; if (detail) return Math.min(99, Number(detail)); if (acquisition.state === "importing") return 75; if (acquisition.state === "failed") return 100; return 12; }
