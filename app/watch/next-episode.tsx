"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { NEXT_EPISODE_COUNTDOWN } from "@/modules/playback/credits-markers";
import { runEpisodeCountdown } from "./episode-countdown";
import styles from "./watch.module.css";

export function NextEpisode({ visible, autoplay, video, advance, busy, error }: {
  visible: boolean; autoplay: boolean; video: RefObject<HTMLVideoElement | null>;
  advance(): void; busy: boolean; error: string | null;
}) {
  const total = NEXT_EPISODE_COUNTDOWN * 1000;
  const [remaining, setRemaining] = useState(total);
  const [cancelled, setCancelled] = useState(false);
  const remainingRef = useRef(total);
  const advanceRef = useRef(advance);
  useEffect(() => { advanceRef.current = advance; }, [advance]);

  useEffect(() => {
    const media = video.current;
    if (!visible || !autoplay || !media || cancelled || busy) return;
    return runEpisodeCountdown(media, document, remainingRef.current, ms => {
      remainingRef.current = ms;
      setRemaining(ms);
    }, () => setCancelled(true), () => advanceRef.current());
  }, [autoplay, busy, cancelled, video, visible]);

  if (!visible) return null;
  const counting = autoplay && !cancelled && !busy;
  return <div className={styles.nextEpisodeAction}>
    {error ? <small role="status">{error}</small> : null}
    <button type="button" data-player-episode-action className={styles.introAction} disabled={busy} onClick={advance}>
      {busy ? "Preparing next episode…" : counting ? `Next Episode · ${Math.ceil(remaining / 1000)}` : "Next Episode"}
    </button>
    {counting ? <button type="button" className={styles.keepWatching} onClick={() => setCancelled(true)}>Keep watching</button> : null}
  </div>;
}
