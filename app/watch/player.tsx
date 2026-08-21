"use client";
/* eslint-disable @next/next/no-html-link-for-pages */

import { useEffect, useRef, useState } from "react";
import { playbackKey, readPlaybackHistory, savePlaybackProgress, type PlaybackContext } from "../playback-history";
import styles from "./watch.module.css";

export function NoviPlayer({ torrentId, fileId, context }: { torrentId: string; fileId: string; context: PlaybackContext | null }) {
  const video = useRef<HTMLVideoElement>(null);
  const lastSaved = useRef(0);
  const embeddedSubtitleReady = useRef(false);
  const [progress, setProgress] = useState(0);
  const [subtitle, setSubtitle] = useState<{ url: string | null; status: string }>(() => ({ url: null, status: context ? "Finding English subtitles…" : "Playback metadata is unavailable for subtitle search." }));
  const source = `/api/v1/acquisition/torbox/streams/${torrentId}/${fileId}`;

  useEffect(() => {
    if (!context) return;
    const controller = new AbortController();
    let objectUrl: string | null = null;
    const parameters = new URLSearchParams({ torrentId, fileId, tvdbId: String(context.tvdbId), mediaType: context.mediaType, title: context.name });
    if (context.year) parameters.set("year", context.year);
    if (context.imdbId) parameters.set("imdbId", context.imdbId);
    if (Number.isInteger(context.seasonNumber)) parameters.set("season", String(context.seasonNumber));
    if (Number.isInteger(context.episodeNumber)) parameters.set("episode", String(context.episodeNumber));
    fetch(`/api/v1/subtitles/english?${parameters}`, { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      if (!response.ok) { const problem = await response.json() as { detail?: string }; throw new Error(problem.detail || "English subtitles are unavailable."); }
      objectUrl = URL.createObjectURL(await response.blob());
      const source = response.headers.get("x-novi-subtitle-source");
      setSubtitle({ url: objectUrl, status: `English subtitles ready · ${response.headers.get("x-novi-subtitle-cache") === "hit" ? "Novi cache" : source === "torbox-sidecar" ? "included with release" : source === "subdl" ? "SubDL" : source === "novi-cache" ? "Novi cache" : "OpenSubtitles"}` });
    }).catch((error) => { if (!controller.signal.aborted && !embeddedSubtitleReady.current) setSubtitle({ url: null, status: error instanceof Error ? error.message : "English subtitles are unavailable." }); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [context, fileId, torrentId]);

  useEffect(() => {
    const persist = () => {
      if (!context || !video.current || !Number.isFinite(video.current.duration)) return;
      savePlaybackProgress(context, window.location.pathname + window.location.search, video.current.currentTime, video.current.duration, video.current.ended);
    };
    window.addEventListener("pagehide", persist);
    return () => { persist(); window.removeEventListener("pagehide", persist); };
  }, [context]);

  function loaded() {
    if (!video.current) return;
    const embedded = [...video.current.textTracks].find((track) => track.label !== "Novi English" && (track.kind === "subtitles" || track.kind === "captions"));
    if (embedded && !subtitle.url) { embedded.mode = "showing"; embeddedSubtitleReady.current = true; setSubtitle({ url: null, status: "English subtitles ready · embedded in release" }); }
    if (!context) return;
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
      <video ref={video} controls autoPlay playsInline src={source} onLoadedMetadata={loaded} onTimeUpdate={timeChanged} onPause={() => persist()} onEnded={() => persist(true)}><track kind="captions" src={subtitle.url || "data:text/vtt,WEBVTT"} srcLang="en" label="Novi English" default={Boolean(subtitle.url)} /></video>
      <div className={styles.progressTrack} aria-hidden="true"><span style={{ width: `${Math.min(100, progress * 100)}%` }} /></div>
      <div className={styles.playerMeta}><span>Streaming privately through Novi · Progress saved on this device</span><a href="/settings#torbox">Open TorBox queue</a></div>
      <p className={subtitle.status.startsWith("English subtitles ready") ? styles.subtitleReady : styles.subtitleStatus}>{subtitle.status}</p>
    </section>
  </main>;
}
