"use client";

import { useEffect, useMemo, useState } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import { isUpcomingRelease, releaseLabel } from "@/modules/tvdb/release";
import { titleHref } from "./catalog-card";
import { featuredPicks } from "./featured-picks";
import { MobileIcon } from "./mobile-icon";
import styles from "./desktop-featured.module.css";
import { AppLink } from "./app-link";

export function DesktopFeatured({ trending, releases, fallback }: {
  trending: CatalogItem[];
  releases: CatalogItem[];
  fallback: CatalogItem;
}) {
  const picks = useMemo(() => {
    const items = featuredPicks(trending, releases, new Date().toISOString().slice(0, 10));
    return items.length ? items : [fallback];
  }, [trending, releases, fallback]);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [visible, setVisible] = useState(true);
  const [desktop, setDesktop] = useState(false);
  const [backdrops, setBackdrops] = useState<Record<string, { imageUrl: string; width: number } | null>>({});
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const currentIndex = index % picks.length;
  const item = picks[currentIndex];
  const upcoming = isUpcomingRelease(item);
  const artworkKey = `${item.mediaType}:${item.tvdbId}`;
  const backdrop = backdrops[artworkKey];
  // Undefined means the lookup is pending; null means the poster fallback is final.
  const artworkUrl = backdrop === undefined ? null : backdrop?.imageUrl || item.imageUrl;
  const landscape = Boolean(backdrop);

  useEffect(() => {
    if (!desktop) return;
    const controller = new AbortController();
    const candidates = [picks[currentIndex], picks[(currentIndex + 1) % picks.length]];
    for (const pick of candidates.filter((candidate, position) => position === 0 || candidate !== candidates[0])) {
      const key = `${pick.mediaType}:${pick.tvdbId}`;
      if (backdrops[key] !== undefined) continue;
      void fetch(`/api/v1/metadata/backdrop?mediaType=${pick.mediaType}&tvdbId=${pick.tvdbId}`, { signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) return null;
          const result = await response.json() as { backdrop: { imageUrl: string; width: number } | null };
          if (result.backdrop) {
            const image = new Image();
            image.src = result.backdrop.imageUrl;
            try { await image.decode(); } catch { return null; }
          }
          return result.backdrop;
        }).then((value) => {
          if (!controller.signal.aborted) setBackdrops((current) => ({ ...current, [key]: value }));
        }).catch(() => {
          if (!controller.signal.aborted) setBackdrops((current) => ({ ...current, [key]: null }));
        });
    }
    return () => controller.abort();
    // Keep requests stable while results arrive; a new slide fetches its next pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desktop, picks, currentIndex]);

  useEffect(() => {
    const screen = window.matchMedia("(min-width: 721px)");
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updateScreen = () => setDesktop(screen.matches);
    const updateVisibility = () => setVisible(!document.hidden);
    const updateMotion = () => { if (motion.matches) setPaused(true); };
    updateScreen(); updateVisibility(); updateMotion();
    screen.addEventListener("change", updateScreen);
    motion.addEventListener("change", updateMotion);
    document.addEventListener("visibilitychange", updateVisibility);
    return () => {
      screen.removeEventListener("change", updateScreen);
      motion.removeEventListener("change", updateMotion);
      document.removeEventListener("visibilitychange", updateVisibility);
    };
  }, []);

  useEffect(() => {
    if (!desktop || paused || hovered || focused || !visible || picks.length < 2) return;
    const timer = window.setInterval(() => setIndex((value) => (value + 1) % picks.length), 20000);
    return () => window.clearInterval(timer);
  }, [desktop, paused, hovered, focused, visible, picks.length, index]);

  return <section data-catalog-hero className={styles.hero} aria-label="Featured titles"
    aria-roledescription="carousel" onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
    onFocusCapture={() => setFocused(true)} onBlurCapture={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
    }}>
    <div key={artworkKey} className={`${styles.artwork} ${landscape ? styles.landscape : styles.poster}`}>
      {artworkUrl && !brokenImages[artworkUrl] ? <img src={artworkUrl} alt="" onError={() => {
        setBrokenImages((current) => ({ ...current, [artworkUrl]: true }));
        if (landscape) setBackdrops((current) => ({ ...current, [artworkKey]: null }));
      }} style={landscape ? { maxWidth: backdrop!.width } : undefined} /> : null}
    </div>
    <div className={styles.shade} />
    <div className={styles.content} role="group" aria-roledescription="slide" aria-label={`${currentIndex + 1} of ${picks.length}`}>
      <p className={styles.label}>{upcoming ? "Coming soon" : "Featured picks"}</p>
      <h1 title={item.name}>{item.name}</h1>
      <p className={styles.metadata}>{item.year || "Year unknown"}<span>·</span>{item.mediaType === "series" ? "TV series" : "Movie"}</p>
      <p className={styles.overview}>{item.overview || ""}</p>
      <div className={styles.actions}>
        <AppLink className={styles.primary} href={titleHref(item)} preview={{ name: item.name, imageUrl: item.imageUrl, year: item.year || null, mediaType: item.mediaType }}><MobileIcon name="play" />{upcoming ? "See release details" : "Request or watch"}</AppLink>
        <AppLink className={styles.secondary} href={titleHref(item)} preview={{ name: item.name, imageUrl: item.imageUrl, year: item.year || null, mediaType: item.mediaType }}>View details</AppLink>
      </div>
      {upcoming ? <p className={styles.metadata}>Coming {releaseLabel(item.releaseDate) || item.year || "soon"}</p> : null}
    </div>
    {picks.length > 1 ? <div data-tv-arrow-skip className={styles.controls}>
      <button type="button" className={styles.arrow} aria-label="Previous featured title" onClick={() => setIndex((currentIndex - 1 + picks.length) % picks.length)}><MobileIcon name="back" /></button>
      <div className={styles.dots}>{picks.map((pick, position) => <button key={`${pick.mediaType}:${pick.tvdbId}`} type="button"
        aria-label={`Feature ${pick.name}`} aria-pressed={currentIndex === position} onClick={() => setIndex(position)}><span /></button>)}</div>
      <button type="button" className={styles.arrow} aria-label="Next featured title" onClick={() => setIndex((currentIndex + 1) % picks.length)}><MobileIcon name="chevron" /></button>
      <button type="button" className={styles.pause} aria-pressed={paused} onClick={() => setPaused(!paused)}>{paused ? "Resume rotation" : "Pause rotation"}</button>
    </div> : null}
  </section>;
}
