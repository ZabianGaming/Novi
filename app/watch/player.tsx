"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { playbackKey, readPlaybackHistory, savePlaybackProgress, type PlaybackContext } from "../playback-history";
import styles from "./watch.module.css";

type SubtitleState = { url: string | null; status: string; label: string };

export function NoviPlayer({ torrentId, fileId, context }: { torrentId: string; fileId: string; context: PlaybackContext | null }) {
  const player = useRef<HTMLElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const externalTrack = useRef<HTMLTrackElement>(null);
  const lastSaved = useRef(0);
  const controlsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [subtitlesOpen, setSubtitlesOpen] = useState(false);
  const [subtitleChoice, setSubtitleChoice] = useState<"english" | "off">("english");
  const [subtitle, setSubtitle] = useState<SubtitleState>(() => ({ url: null, label: "English", status: context ? "Finding English subtitles…" : "Playback metadata is unavailable for subtitle search." }));
  const source = `/api/v1/acquisition/torbox/streams/${torrentId}/${fileId}`;
  const backHref = context ? `/title/${context.mediaType}/${context.tvdbId}` : "/";

  const persist = useCallback((ended = false) => {
    if (context && video.current && Number.isFinite(video.current.duration)) savePlaybackProgress(context, window.location.pathname + window.location.search, video.current.currentTime, video.current.duration, ended);
  }, [context]);

  const closePlayer = useCallback(() => {
    persist();
    window.location.assign(backHref);
  }, [backHref, persist]);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    if (controlsTimer.current) clearTimeout(controlsTimer.current);
    if (playing && !subtitlesOpen) controlsTimer.current = setTimeout(() => setControlsVisible(false), 2_800);
  }, [playing, subtitlesOpen]);

  useEffect(() => {
    if (controlsTimer.current) clearTimeout(controlsTimer.current);
    if (playing && controlsVisible && !subtitlesOpen) controlsTimer.current = setTimeout(() => setControlsVisible(false), 2_800);
    return () => { if (controlsTimer.current) clearTimeout(controlsTimer.current); };
  }, [controlsVisible, playing, subtitlesOpen]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); closePlayer(); return; }
      if (event.key === " " && event.target === document.body) { event.preventDefault(); void togglePlayback(video.current); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closePlayer]);

  useEffect(() => {
    const onFullscreen = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => document.removeEventListener("fullscreenchange", onFullscreen);
  }, []);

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
      const provider = response.headers.get("x-novi-subtitle-cache") === "hit" ? "Novi cache" : response.headers.get("x-novi-subtitle-source") === "torbox-sidecar" ? "included with release" : response.headers.get("x-novi-subtitle-source") === "subdl" ? "SubDL" : response.headers.get("x-novi-subtitle-source") === "novi-cache" ? "Novi cache" : "OpenSubtitles";
      setSubtitle({ url: objectUrl, label: `English · ${provider}`, status: `English subtitles ready · ${provider}` });
    }).catch((error) => { if (!controller.signal.aborted) setSubtitle({ url: null, label: "English unavailable", status: error instanceof Error ? error.message : "English subtitles are unavailable." }); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [context, fileId, torrentId]);

  useEffect(() => {
    if (externalTrack.current) externalTrack.current.track.mode = subtitleChoice === "english" && subtitle.url ? "showing" : "disabled";
  }, [subtitle.url, subtitleChoice]);

  useEffect(() => {
    const save = () => persist();
    window.addEventListener("pagehide", save);
    return () => { save(); window.removeEventListener("pagehide", save); };
  }, [persist]);

  function loaded() {
    if (!video.current) return;
    setDuration(Number.isFinite(video.current.duration) ? video.current.duration : 0);
    if (externalTrack.current) externalTrack.current.track.mode = subtitleChoice === "english" && subtitle.url ? "showing" : "disabled";
    if (!context) return;
    const saved = readPlaybackHistory().find((item) => item.key === playbackKey(context));
    if (saved && !saved.completed && saved.positionSeconds >= 10 && saved.positionSeconds < video.current.duration - 30) video.current.currentTime = saved.positionSeconds;
  }

  function timeChanged() {
    if (!video.current) return;
    const mediaDuration = Number.isFinite(video.current.duration) ? video.current.duration : 0;
    setCurrentTime(video.current.currentTime);
    setDuration(mediaDuration);
    if (context && Date.now() - lastSaved.current >= 5_000) { lastSaved.current = Date.now(); savePlaybackProgress(context, window.location.pathname + window.location.search, video.current.currentTime, mediaDuration); }
  }

  function chooseSubtitles(choice: "english" | "off") {
    setSubtitleChoice(choice);
    setSubtitlesOpen(false);
    if (externalTrack.current) externalTrack.current.track.mode = choice === "english" && subtitle.url ? "showing" : "disabled";
    revealControls();
  }

  function seek(value: number) { if (video.current && Number.isFinite(value)) { video.current.currentTime = value; setCurrentTime(value); } }
  function changeVolume(value: number) { if (video.current) { video.current.volume = value; video.current.muted = value === 0; setVolume(value); setMuted(value === 0); } }
  function toggleMute() { if (video.current) { video.current.muted = !video.current.muted; setMuted(video.current.muted); } }
  async function toggleFullscreen() { if (!document.fullscreenElement) await player.current?.requestFullscreen(); else await document.exitFullscreen(); }

  const primaryTitle = context?.name || "Novi playback";
  const secondaryTitle = context?.mediaType === "series" ? `${seasonEpisode(context)}${context.episodeName ? ` · ${context.episodeName}` : ""}` : context?.year || "Now playing";

  return <main className={styles.page}>
    <section ref={player} className={styles.player} onPointerMove={revealControls} onPointerDown={revealControls} onMouseLeave={() => playing && !subtitlesOpen && setControlsVisible(false)}>
      {/* Subtitle availability is dynamic; the track is mounted and explicitly activated when discovery completes. */}
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <video ref={video} autoPlay playsInline src={source} onClick={() => void togglePlayback(video.current)} onLoadedMetadata={loaded} onTimeUpdate={timeChanged} onPlay={() => { setPlaying(true); setControlsVisible(true); setWaiting(false); }} onPause={() => { setPlaying(false); persist(); }} onWaiting={() => setWaiting(true)} onPlaying={() => setWaiting(false)} onEnded={() => { setPlaying(false); persist(true); revealControls(); }}>
        {subtitle.url ? <track key={subtitle.url} ref={externalTrack} kind="subtitles" src={subtitle.url} srcLang="en" label="Novi English" default={subtitleChoice === "english"} /> : null}
      </video>
      {waiting ? <div className={styles.spinner} role="status" aria-label="Buffering" /> : null}
      <div className={`${styles.chrome} ${controlsVisible || !playing || subtitlesOpen ? styles.chromeVisible : ""}`}>
        <div className={styles.topBar}><div className={styles.titleBlock}><strong>{primaryTitle}</strong><span>{secondaryTitle}</span></div><button className={styles.closeButton} type="button" onClick={closePlayer} aria-label="Close playback and return to details">×</button></div>
        <div className={styles.centerControl}><button type="button" onClick={() => void togglePlayback(video.current)} aria-label={playing ? "Pause" : "Play"}><PlayerIcon name={playing ? "pause" : "play"} /></button></div>
        <div className={styles.bottomBar}>
          <input className={styles.seek} type="range" min="0" max={Math.max(duration, 0.01)} step="0.1" value={Math.min(currentTime, Math.max(duration, 0.01))} onChange={(event) => seek(Number(event.target.value))} aria-label="Playback position" style={{ "--progress": `${duration ? currentTime / duration * 100 : 0}%` } as React.CSSProperties} />
          <div className={styles.controlRow}>
            <button type="button" onClick={() => void togglePlayback(video.current)} aria-label={playing ? "Pause" : "Play"}><PlayerIcon name={playing ? "pause" : "play"} /></button>
            <button type="button" onClick={toggleMute} aria-label={muted ? "Unmute" : "Mute"}><PlayerIcon name={muted || volume === 0 ? "muted" : "volume"} /></button>
            <input className={styles.volume} type="range" min="0" max="1" step="0.05" value={muted ? 0 : volume} onChange={(event) => changeVolume(Number(event.target.value))} aria-label="Volume" />
            <span className={styles.time}>{formatTime(currentTime)} / {formatTime(duration)}</span><div className={styles.controlSpacer} />
            <div className={styles.subtitleControl}>
              {subtitlesOpen ? <div className={styles.subtitleMenu} role="menu" aria-label="Subtitles"><strong>Subtitles</strong><button type="button" role="menuitemradio" aria-checked={subtitleChoice === "off"} onClick={() => chooseSubtitles("off")}><span>Off</span>{subtitleChoice === "off" ? <b>✓</b> : null}</button><button type="button" role="menuitemradio" aria-checked={subtitleChoice === "english"} disabled={!subtitle.url} onClick={() => chooseSubtitles("english")}><span>{subtitle.label}</span>{subtitleChoice === "english" && subtitle.url ? <b>✓</b> : null}</button><small>{subtitle.status}</small></div> : null}
              <button className={subtitleChoice === "english" && subtitle.url ? styles.activeControl : ""} type="button" onClick={() => { setSubtitlesOpen((open) => !open); revealControls(); }} aria-label="Choose subtitles" aria-haspopup="menu" aria-expanded={subtitlesOpen}>CC</button>
            </div>
            <button type="button" onClick={() => void toggleFullscreen()} aria-label={fullscreen ? "Exit full screen" : "Enter full screen"}><PlayerIcon name={fullscreen ? "collapse" : "expand"} /></button>
          </div>
        </div>
      </div>
    </section>
  </main>;
}

async function togglePlayback(video: HTMLVideoElement | null) { if (!video) return; if (video.paused) await video.play(); else video.pause(); }
function formatTime(value: number) { if (!Number.isFinite(value) || value < 0) return "0:00"; const total = Math.floor(value); const hours = Math.floor(total / 3600); const minutes = Math.floor(total % 3600 / 60); const seconds = String(total % 60).padStart(2, "0"); return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`; }
function seasonEpisode(context: PlaybackContext) { return Number.isInteger(context.seasonNumber) && Number.isInteger(context.episodeNumber) ? `S${context.seasonNumber} E${context.episodeNumber}` : "Episode"; }
function PlayerIcon({ name }: { name: "play" | "pause" | "volume" | "muted" | "expand" | "collapse" }) {
  if (name === "play") return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 4 13 8-13 8z" /></svg>;
  if (name === "pause") return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h4v16H6zm8 0h4v16h-4z" /></svg>;
  if (name === "volume" || name === "muted") return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z" />{name === "volume" ? <><path d="M16 8c1.2 1 1.8 2.3 1.8 4S17.2 15 16 16" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M18.5 5.5c2 1.7 3 3.8 3 6.5s-1 4.8-3 6.5" fill="none" stroke="currentColor" strokeWidth="2" /></> : <path d="m16 9 5 6m0-6-5 6" fill="none" stroke="currentColor" strokeWidth="2" />} </svg>;
  const inward = name === "collapse";
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={inward ? "M9 3v6H3m12-6v6h6M9 21v-6H3m12 6v-6h6" : "M9 3H3v6m12-6h6v6M9 21H3v-6m12 6h6v-6"} fill="none" stroke="currentColor" strokeWidth="2" /></svg>;
}
