"use client";
import { useMemo, useRef, useState } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import { acquireWatch, contextFor, type ActionTitle, type RequestTarget } from "./acquisition-client";
import { playbackHref } from "./playback-history";
import { PlaybackLauncherProvider, usePlaybackLauncher } from "./watch/playback-launcher";
import { MobileIcon } from "./mobile-icon";
import { CardQuickActions } from "./card-quick-actions";
import { featuredPicks } from "./featured-picks";
import styles from "./mobile-featured.module.css";
import { AppLink } from "./app-link";

interface ContinueFeature { id: string; name: string; imageUrl: string | null; label: string; detail: string; progress: number | null; title: ActionTitle; target: RequestTarget }
export function MobileFeatured({ items, trending, releases, fallback }: { items: ContinueFeature[]; trending: CatalogItem[]; releases: CatalogItem[]; fallback: CatalogItem }) {
  const rail = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const choices = useMemo(() => {
    const continuing = items.slice(0, 6).map((resume) => ({ resume, catalog: { ...resume.title, name: resume.name, imageUrl: resume.imageUrl, releaseDate: resume.title.releaseDate ?? null, overview: resume.title.overview ?? null, slug: null, score: 0 } as CatalogItem }));
    const picks = featuredPicks(trending, releases, new Date().toISOString().slice(0, 10));
    const seen = new Set<string>();
    return [...continuing, ...(picks.length ? picks : [fallback]).map((catalog) => ({ catalog, resume: null }))].filter(({ catalog }) => {
      const key = `${catalog.mediaType}:${catalog.tvdbId}`; if (seen.has(key)) return false; seen.add(key); return true;
    }).slice(0, 8);
  }, [items, trending, releases, fallback]);
  function select(position: number) {
    const element = rail.current; const card = element?.children[position] as HTMLElement | undefined;
    if (!element || !card) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollTo({ left: card.offsetLeft - (element.clientWidth - card.clientWidth) / 2, behavior: reduce ? "instant" : "smooth" });
  }
  function updateIndex() {
    const element = rail.current; if (!element) return;
    const center = element.getBoundingClientRect().left + element.clientWidth / 2;
    const distances = Array.from(element.children).map((child) => { const box = child.getBoundingClientRect(); return Math.abs(box.left + box.width / 2 - center); });
    setIndex(distances.indexOf(Math.min(...distances)));
  }
  return <section className={styles.carousel} aria-label="Featured media" aria-roledescription="carousel">
    {/* A focusable scroll region supports arrow keys without changing slide button semantics. */}
    {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
    <div role="region" className={styles.rail} ref={rail} onScroll={updateIndex} tabIndex={0} aria-label="Swipe through featured titles" onKeyDown={(event) => {
      if (event.target !== event.currentTarget || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault(); select((index + (event.key === "ArrowRight" ? 1 : -1) + choices.length) % choices.length);
    }}>
      {choices.map(({ catalog, resume }, position) => {
        const href = `/title/${catalog.mediaType}/${catalog.tvdbId}${resume?.target.kind === "episode" ? `?season=${resume.target.seasonNumber}&episode=${resume.target.episodeNumber}#episode-s${resume.target.seasonNumber}-e${resume.target.episodeNumber}` : ""}`;
        return <article className={styles.card} key={`${catalog.mediaType}:${catalog.tvdbId}`} role="group" aria-roledescription="slide" aria-label={`${position + 1} of ${choices.length}: ${catalog.name}`}>
          {catalog.imageUrl ? <img className={styles.artwork} src={catalog.imageUrl} alt="" loading={position ? "lazy" : "eager"} /> : null}
          <CardQuickActions item={catalog} target={resume?.target} />
          <div className={styles.content}>
            <span className={styles.label}>{resume ? "Continue Watching" : "Featured"}</span><h2>{catalog.name}</h2>
            <p className={styles.meta}>{resume?.detail || [catalog.year, catalog.mediaType === "series" ? "TV Series" : "Movie"].filter(Boolean).join(" · ")}</p>
            {catalog.overview ? <p className={styles.overview}>{catalog.overview}</p> : null}
            {resume?.progress != null ? <div className={styles.progress} aria-label={`${Math.round(resume.progress)}% watched`}><span style={{width:`${resume.progress}%`}} /></div> : null}
            <PlaybackLauncherProvider><FeatureActions item={resume} catalog={catalog} href={href} /></PlaybackLauncherProvider>
          </div>
        </article>;
      })}
    </div>
    {choices.length > 1 ? <div className={styles.dots} aria-label="Featured titles">{choices.map(({ catalog }, position) => <button key={`${catalog.mediaType}:${catalog.tvdbId}`} type="button" aria-label={`Feature ${catalog.name}`} aria-pressed={position === Math.min(index, choices.length - 1)} onClick={() => select(position)} />)}</div> : null}
  </section>;
}
function FeatureActions({ item, catalog, href }: { item: ContinueFeature | null; catalog: CatalogItem; href: string }) {
  const launcher = usePlaybackLauncher(); const [busy, setBusy] = useState(false); const [message, setMessage] = useState<string | null>(null);
  async function play() {
    if (busy || !launcher) return; setBusy(true);
    try { const title = item?.title ?? catalog; const target = item?.target ?? {kind:"title" as const}; const context = contextFor(title, target); await launcher.launch(context, async (update, signal, onDeviceRegistered) => playbackHref(await acquireWatch(title, target, update, signal, { directOnly:true, onDeviceRegistered }), context), setMessage); }
    catch (failure) { setMessage(failure instanceof Error ? failure.message : "Playback could not be prepared."); } finally { setBusy(false); }
  }
  return <div className={styles.actionArea}><div className={styles.actions}>
    {!item && catalog.mediaType === "series" ? <AppLink className={styles.primary} href={href} preview={{ name: catalog.name, imageUrl: catalog.imageUrl, year: catalog.year || null, mediaType: catalog.mediaType }}><MobileIcon name="play" />View episodes</AppLink> : <button className={styles.primary} type="button" disabled={busy} onClick={() => void play()}><MobileIcon name="play" />{busy ? "Preparing…" : item ? item.label.startsWith("Resume") ? "Resume" : "Watch next" : "Play now"}</button>}
    <AppLink className={styles.secondary} href={href} preview={{ name: catalog.name, imageUrl: catalog.imageUrl, year: catalog.year || null, mediaType: catalog.mediaType }}>View details<MobileIcon name="chevron" /></AppLink>
  </div>{message ? <p className={styles.status} role="status">{message}</p> : null}{busy ? <button className={styles.cancel} type="button" onClick={() => { launcher?.cancel(); setMessage("Playback preparation cancelled."); }}>Cancel</button> : null}</div>;
}
