"use client";

import { useState } from "react";
import styles from "./title/title.module.css";

const HISTORY_KEY = "novi:watch-history:v1";
const REQUEST_KEY = "novi:requests:v1";

export interface ActionTitle {
  tvdbId: number;
  mediaType: "series" | "movie";
  name: string;
  year: string | null;
}

interface RequestTarget {
  kind: "title" | "season" | "episode";
  seasonNumber?: number;
  episodeNumber?: number;
  episodeTvdbId?: number;
}

export function TitleActions({ title, watchHref }: { title: ActionTitle; watchHref: string | null }) {
  const [message, setMessage] = useState<string | null>(null);

  async function request() {
    setMessage(await saveRequest(title, { kind: "title" }));
  }

  function recordWatch() {
    const next = { ...title, watchedAt: new Date().toISOString() };
    const stored = readArray(HISTORY_KEY).filter((item) => !(item && typeof item === "object" && (item as { tvdbId?: number }).tvdbId === title.tvdbId));
    localStorage.setItem(HISTORY_KEY, JSON.stringify([next, ...stored].slice(0, 100)));
  }

  return (
    <div className={styles.actionArea}>
      <div className={styles.actions}>
        {watchHref ? <a className={styles.watchButton} href={watchHref} onClick={recordWatch}><span aria-hidden="true">▶</span> Watch now</a> : <span className={styles.watchUnavailable} title="No matching ready file is available in TorBox">Watch unavailable</span>}
        <button className={styles.requestButton} type="button" onClick={request}>＋ Request {title.mediaType === "series" ? "series" : "movie"}</button>
      </div>
      <p className={styles.availability}>{watchHref ? "Ready to stream privately from TorBox." : "Request this title to start an indexer search. Watch Now appears when a matching TorBox file is ready."}</p>
      <p className={styles.actionMessage} aria-live="polite">{message}</p>
    </div>
  );
}

export function RequestButton({ title, target, label }: { title: ActionTitle; target: RequestTarget; label: string }) {
  const [requested, setRequested] = useState(false);
  async function request() {
    await saveRequest(title, target);
    setRequested(true);
  }
  return <button className={requested ? styles.requestedButton : styles.smallRequest} type="button" onClick={request}>{requested ? "✓ Requested" : label}</button>;
}

async function saveRequest(title: ActionTitle, target: RequestTarget) {
  const request = { id: crypto.randomUUID(), ...title, ...target, requestedAt: new Date().toISOString(), state: "searching" };
  const stored = readArray(REQUEST_KEY);
  localStorage.setItem(REQUEST_KEY, JSON.stringify([request, ...stored].slice(0, 250)));
  const suffix = target.kind === "season" ? ` S${String(target.seasonNumber).padStart(2, "0")}` : target.kind === "episode" ? ` S${String(target.seasonNumber).padStart(2, "0")}E${String(target.episodeNumber).padStart(2, "0")}` : "";
  try {
    const response = await fetch(`/api/v1/indexers/search?query=${encodeURIComponent(`${title.name}${suffix}`)}`);
    if (response.ok) return "Request saved. Novi completed the initial indexer search.";
  } catch {
    // The request remains queued locally when no provider can be reached.
  }
  return "Request saved on this device. Indexer search will resume when a provider is available.";
}

function readArray(key: string): unknown[] {
  try { const value = JSON.parse(localStorage.getItem(key) || "[]"); return Array.isArray(value) ? value : []; }
  catch { return []; }
}
