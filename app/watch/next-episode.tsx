"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { armEpisodeEndAdvance } from "./episode-end";
import styles from "./watch.module.css";

export function NextEpisode({ visible, autoplay, video, advance, busy, error }: {
  visible: boolean; autoplay: boolean; video: RefObject<HTMLVideoElement | null>;
  advance(): void; busy: boolean; error: string | null;
}) {
  const [cancelled, setCancelled] = useState(false);
  const advanceRef = useRef(advance);
  useEffect(() => { advanceRef.current = advance; }, [advance]);

  useEffect(() => {
    const media = video.current;
    if (!autoplay || !media || cancelled || busy) return;
    return armEpisodeEndAdvance(media, document, () => setCancelled(true), () => advanceRef.current());
  }, [autoplay, busy, cancelled, video]);

  if (!visible) return null;
  const advanceAtEnd = autoplay && !cancelled && !busy;
  return <div className={styles.nextEpisodeAction}>
    {error ? <small role="status">{error}</small> : null}
    <button type="button" data-player-episode-action className={styles.introAction} disabled={busy} onClick={advance}>
      {busy ? "Preparing next episode…" : "Next Episode"}
    </button>
    {advanceAtEnd ? <button type="button" className={styles.keepWatching} onClick={() => setCancelled(true)}>Keep watching</button> : null}
  </div>;
}
