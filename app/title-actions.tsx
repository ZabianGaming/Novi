"use client";

import { useState } from "react";
import styles from "./title/title.module.css";

const HISTORY_KEY = "novi:watch-history:v1";

export interface ActionTitle {
  tvdbId: number;
  mediaType: "series" | "movie";
  name: string;
  year: string | null;
  imdbId?: string | null;
}

interface RequestTarget {
  kind: "title" | "season" | "episode";
  seasonNumber?: number;
  episodeNumber?: number;
  episodeTvdbId?: number;
}

export function TitleActions({ title, watchHref }: { title: ActionTitle; watchHref: string | null }) {
  const [message, setMessage] = useState<string | null>(null);
  const [watching, setWatching] = useState(false);
  const [requesting, setRequesting] = useState(false);

  async function request() {
    setRequesting(true);
    setMessage(await requestLibrary(title, { kind: "title" }));
    setRequesting(false);
  }

  async function watch() {
    setWatching(true); setMessage("Searching configured indexers for a playable torrent…");
    try {
      const response = await fetch("/api/v1/acquisition/watch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(acquisitionBody(title, { kind: "title" })) });
      const payload = await response.json() as { state?: string; streamHref?: string; detail?: string; jobId?: string | null };
      if (!response.ok) throw new Error(payload.detail || "Novi could not start Watch Now.");
      if (payload.streamHref) return beginPlayback(title, payload.streamHref);
      setMessage(payload.detail || "TorBox is preparing the selected release…");
      for (let attempt = 0; attempt < 40; attempt += 1) {
        await delay(3_000);
        const status = await fetch(`/api/v1/acquisition/watch?title=${encodeURIComponent(title.name)}${payload.jobId ? `&jobId=${encodeURIComponent(payload.jobId)}` : ""}`, { cache: "no-store" });
        const next = await status.json() as { state?: string; streamHref?: string; detail?: string; progress?: number };
        if (!status.ok) throw new Error(next.detail || "Playback status is unavailable.");
        if (next.streamHref) return beginPlayback(title, next.streamHref);
        setMessage(next.progress === undefined ? next.detail || "TorBox is preparing the release…" : `${next.detail || "TorBox is preparing the release."} ${Math.round(next.progress * 100)}%`);
      }
      setMessage("TorBox is still preparing this title. Press Watch Now again to resume checking.");
    } catch (error) {
      setMessage(`${error instanceof Error ? error.message : "Watch Now failed."} Check Indexers in Settings.`);
    } finally { setWatching(false); }
  }

  function recordWatch() {
    const next = { ...title, watchedAt: new Date().toISOString() };
    const stored = readArray(HISTORY_KEY).filter((item) => !(item && typeof item === "object" && (item as { tvdbId?: number }).tvdbId === title.tvdbId));
    localStorage.setItem(HISTORY_KEY, JSON.stringify([next, ...stored].slice(0, 100)));
  }

  return (
    <div className={styles.actionArea}>
      <div className={styles.actions}>
        {watchHref ? <a className={styles.watchButton} href={watchHref} onClick={recordWatch}><span aria-hidden="true">▶</span> Watch now</a> : <button className={styles.watchButton} type="button" onClick={watch} disabled={watching}><span aria-hidden="true">▶</span> {watching ? "Preparing…" : "Watch now"}</button>}
        <button className={styles.requestButton} type="button" onClick={request} disabled={requesting}>＋ {requesting ? "Requesting…" : `Request ${title.mediaType === "series" ? "series" : "movie"}`}</button>
      </div>
      <p className={styles.availability}>{watchHref ? "Ready to stream privately from TorBox." : "Watch Now searches indexers and sends the best playable torrent to TorBox. Request imports the ready file into Novi library storage."}</p>
      <p className={styles.actionMessage} aria-live="polite">{message}</p>
    </div>
  );
}

export function RequestButton({ title, target, label }: { title: ActionTitle; target: RequestTarget; label: string }) {
  const [state, setState] = useState<"idle" | "working" | "stored" | "failed">("idle");
  async function request() {
    setState("working");
    const result = await requestLibrary(title, target);
    setState(result.startsWith("Saved") ? "stored" : "failed");
  }
  return <button className={state === "stored" ? styles.requestedButton : styles.smallRequest} type="button" onClick={request} disabled={state === "working"}>{state === "working" ? "Working…" : state === "stored" ? "✓ Stored" : state === "failed" ? "Retry" : label}</button>;
}

async function requestLibrary(title: ActionTitle, target: RequestTarget) {
  try {
    const response = await fetch("/api/v1/acquisition/requests", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(acquisitionBody(title, target)) });
    const payload = await response.json() as { id?: string; detail?: string };
    if (!response.ok || !payload.id) throw new Error(payload.detail || "The library request failed.");
    for (let attempt = 0; attempt < 80; attempt += 1) {
      await delay(3_000);
      const status = await fetch(`/api/v1/acquisition/requests/${payload.id}`, { cache: "no-store" });
      const next = await status.json() as { state?: string; detail?: string };
      if (!status.ok || next.state === "failed") throw new Error(next.detail || "The library import failed.");
      if (next.state === "stored") return `Saved ${scopeLabel(target)} to Novi library storage.`;
    }
    return "The request is still downloading. Novi will retain its server-side acquisition record.";
  } catch (error) { return `${error instanceof Error ? error.message : "The library request failed."} Check Indexers and Storage in Settings.`; }
}

function acquisitionBody(title: ActionTitle, target: RequestTarget) { const suffix = target.kind === "season" ? ` S${String(target.seasonNumber).padStart(2, "0")}` : target.kind === "episode" ? ` S${String(target.seasonNumber).padStart(2, "0")}E${String(target.episodeNumber).padStart(2, "0")}` : ""; return { tvdbId: title.tvdbId, mediaType: title.mediaType, title: title.name, year: title.year, imdbId: title.imdbId ?? null, scope: scopeLabel(target), query: `${title.name}${suffix}`, season: target.seasonNumber ?? null, episode: target.episodeNumber ?? null }; }
function scopeLabel(target: RequestTarget) { return target.kind === "season" ? `season ${target.seasonNumber}` : target.kind === "episode" ? `season ${target.seasonNumber}, episode ${target.episodeNumber}` : "title"; }
function beginPlayback(title: ActionTitle, href: string) { const next = { ...title, watchedAt: new Date().toISOString() }; const stored = readArray(HISTORY_KEY).filter((item) => !(item && typeof item === "object" && (item as { tvdbId?: number }).tvdbId === title.tvdbId)); localStorage.setItem(HISTORY_KEY, JSON.stringify([next, ...stored].slice(0, 100))); window.location.assign(href); }
function delay(milliseconds: number) { return new Promise((resolve) => setTimeout(resolve, milliseconds)); }
function readArray(key: string): unknown[] {
  try { const value = JSON.parse(localStorage.getItem(key) || "[]"); return Array.isArray(value) ? value : []; }
  catch { return []; }
}
