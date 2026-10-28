"use client";

import { useEffect, useRef, useState } from "react";
import type { PlaylistSummary } from "@/modules/playlists/store";
import styles from "./public-playlist-banner.module.css";

export function PublicPlaylistBanner({ playlist }: { playlist: PlaylistSummary }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [resolved, setResolved] = useState<{ id: string; url: string | null } | null>(null);
  const url = playlist.bannerUrl ?? (resolved?.id === playlist.id ? resolved.url : null);
  useEffect(() => {
    if (playlist.bannerUrl || !playlist.isPublic) return;
    const controller = new AbortController();
    const element = anchor.current;
    let started = false;
    const load = () => {
      if (started) return;
      started = true;
      void fetch(`/api/v1/playlists/public/${encodeURIComponent(playlist.id)}/banner`, { signal: controller.signal, cache: "no-store" })
        .then(async response => {
          if (!response.ok) return null;
          const data = await response.json() as { bannerUrl?: string | null };
          return data.bannerUrl ?? null;
        })
        .then(url => { if (!controller.signal.aborted) setResolved({ id: playlist.id, url }); })
        .catch(() => { /* Artwork is optional; navigation remains available. */ });
    };
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { load(); observer?.disconnect(); }
    }, { rootMargin: "200px" });
    if (observer && element) observer.observe(element); else load();
    return () => { controller.abort(); observer?.disconnect(); };
  }, [playlist.id, playlist.bannerUrl, playlist.isPublic, playlist.updatedAt]);
  return <span className={styles.artwork} ref={anchor} aria-hidden="true">
    {url ? <img key={url} className={styles.image} src={url} alt="" loading="lazy" onError={event => { event.currentTarget.hidden = true; }} /> : null}
    <span className={styles.shade} />
  </span>;
}
