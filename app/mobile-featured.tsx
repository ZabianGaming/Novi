"use client";
import { useState } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import { acquireWatch, contextFor, type ActionTitle, type RequestTarget } from "./acquisition-client";
import { playbackHref } from "./playback-history";
import { PlaybackLauncherProvider, usePlaybackLauncher } from "./watch/playback-launcher";
import { MobileIcon } from "./mobile-icon";
import styles from "./mobile.module.css";

interface ContinueFeature { id: string; name: string; imageUrl: string | null; label: string; detail: string; progress: number | null; title: ActionTitle; target: RequestTarget }
export function MobileFeatured({ items, fallback }: { items: ContinueFeature[]; fallback: CatalogItem }) {
  const [index, setIndex] = useState(0); const choices = items.slice(0, 6); const item = choices.length ? choices[index % choices.length] : null;
  const href = item ? `/title/${item.title.mediaType}/${item.title.tvdbId}${item.target.kind === "episode" ? `?season=${item.target.seasonNumber}&episode=${item.target.episodeNumber}#episode-s${item.target.seasonNumber}-e${item.target.episodeNumber}` : ""}` : `/title/${fallback.mediaType}/${fallback.tvdbId}`;
  return <section className={styles.featured} aria-label="Featured media" style={{ "--feature-image": `url("${item?.imageUrl || fallback.imageUrl || ""}")` } as React.CSSProperties}>
    <span className={styles.featureLabel}>{item ? "Continue Watching" : "Featured"}</span><h1>{item?.name || fallback.name}</h1><p className={styles.featureMeta}>{item?.detail || `${fallback.year || ""} · ${fallback.mediaType === "series" ? "TV series" : "Movie"}`}</p>
    {item?.progress !== null && item ? <div className={styles.progress} aria-label={`${Math.round(item.progress || 0)}% watched`}><span style={{ width: `${item.progress || 0}%` }} /></div> : null}
    {item ? <PlaybackLauncherProvider key={item.id}><FeatureActions item={item} href={href} /></PlaybackLauncherProvider> : <div className={styles.featureActions}><a className={styles.primary} href={href}><MobileIcon name="play" />View details</a><a className={styles.secondary} href="/browse">Browse</a></div>}
    {choices.length > 1 ? <div className={styles.dots} aria-label="Featured titles">{choices.map((choice, position) => <button key={choice.id} type="button" aria-label={`Feature ${choice.name}`} aria-pressed={position === index % choices.length} onClick={() => setIndex(position)} />)}</div> : null}
  </section>;
}
function FeatureActions({ item, href }: { item: ContinueFeature; href: string }) {
  const launcher = usePlaybackLauncher(); const [busy, setBusy] = useState(false); const [message, setMessage] = useState<string | null>(null);
  async function play() {
    if (busy || !launcher) return; setBusy(true);
    try { const context = contextFor(item.title, item.target); await launcher.launch(context, async (update, signal) => playbackHref(await acquireWatch(item.title, item.target, update, signal), context), setMessage); }
    catch (failure) { setMessage(failure instanceof Error ? failure.message : "Playback could not be prepared."); } finally { setBusy(false); }
  }
  return <><div className={styles.featureActions}><button className={styles.primary} type="button" disabled={busy} onClick={() => void play()}><MobileIcon name="play" />{busy ? "Preparing…" : item.label.startsWith("Resume") ? "Resume" : "Watch next"}</button><a className={styles.secondary} href={href}>More Info<MobileIcon name="chevron" /></a></div>{message ? <p className={styles.featureStatus} role="status">{message}</p> : null}{busy ? <button className={styles.secondary} type="button" onClick={() => { launcher?.cancel(); setMessage("Playback preparation cancelled."); }}>Cancel</button> : null}</>;
}
