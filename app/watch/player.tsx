"use client";
/* eslint-disable @next/next/no-html-link-for-pages */

import { useEffect, useRef, useState } from "react";
import { playbackKey, readPlaybackHistory, savePlaybackProgress, type PlaybackContext } from "../playback-history";
import styles from "./watch.module.css";

export function NoviPlayer({ torrentId, fileId, context }: { torrentId: string; fileId: string; context: PlaybackContext | null }) {
  const video = useRef<HTMLVideoElement>(null);
  const lastSaved = useRef(0);
  const [progress, setProgress] = useState(0);
  const source = `/api/v1/acquisition/torbox/streams/${torrentId}/${fileId}`;

  useEffect(() => {
    const persist = () => {
      if (!context || !video.current || !Number.isFinite(video.current.duration)) return;
      savePlaybackProgress(context, window.location.pathname + window.location.search, video.current.currentTime, video.current.duration, video.current.ended);
    };
    window.addEventListener("pagehide", persist);
    return () => { persist(); window.removeEventListener("pagehide", persist); };
  }, [context]);

  function loaded() {
    if (!context || !video.current) return;
    const saved = readPlaybackHistory().find((item) => item.key === playbackKey(context));
    if (saved && !saved.completed && saved.positionSeconds >= 10 && saved.positionSeconds < video.current.duration - 30) video.current.currentTime = saved.positionSeconds;
  }

  function timeChanged() {
    if (!video.current) return;
    const duration = Number.isFinite(video.current.duration) ? video.current.duration : 0;
    setProgress(duration ? video.current.currentTime / duration : 0);
    if (context && Date.now() - lastSaved.current >= 5_000) { lastSaved.current = Date.now(); savePlaybackProgress(context, window.location.pathname + window.location.search, video.current.currentTime, duration); }
  }

  function persist(ended = false) {
    if (context && video.current && Number.isFinite(video.current.duration)) savePlaybackProgress(context, window.location.pathname + window.location.search, video.current.currentTime, video.current.duration, ended);
  }

  const backHref = context ? `/title/${context.mediaType}/${context.tvdbId}` : "/";
  return <main className={styles.page}>
    <header><a className={styles.brand} href="/">NOVI</a><a href={backHref}>‹ Back to details</a></header>
    <section className={styles.player}>
      <div className={styles.nowPlaying}><span>{context?.mediaType === "series" ? `S${context.seasonNumber} E${context.episodeNumber}` : "Now playing"}</span><h1>{context?.episodeName || context?.name || "Novi playback"}</h1>{context?.episodeName ? <p>{context.name}</p> : null}</div>
      <video ref={video} controls autoPlay playsInline src={source} onLoadedMetadata={loaded} onTimeUpdate={timeChanged} onPause={() => persist()} onEnded={() => persist(true)}><track kind="captions" srcLang="en" label="Captions" /></video>
      <div className={styles.progressTrack} aria-hidden="true"><span style={{ width: `${Math.min(100, progress * 100)}%` }} /></div>
      <div className={styles.playerMeta}><span>Streaming privately through Novi · Progress saved on this device</span><a href="/settings#torbox">Open TorBox queue</a></div>
    </section>
  </main>;
}
