"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { playbackKey, readPlaybackHistory, savePlaybackProgress, type PlaybackContext } from "../playback-history";
import styles from "./watch.module.css";

type SubtitleState = { url: string | null; status: string; label: string };
type WebKitFullscreenVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void; webkitExitFullscreen?: () => void; webkitDisplayingFullscreen?: boolean };
type RemotePlaybackController = EventTarget & { state: "connecting" | "connected" | "disconnected"; prompt: () => Promise<void>; watchAvailability?: (callback: (available: boolean) => void) => Promise<number>; cancelWatchAvailability?: (id?: number) => Promise<void> };
type RemotePlaybackVideo = HTMLVideoElement & { remote?: RemotePlaybackController; webkitShowPlaybackTargetPicker?: () => void };
const airPlayAttributes = { "x-webkit-airplay": "allow" } as Record<string, string>;

export function NoviPlayer({ torrentId, fileId, context }: { torrentId: string; fileId: string; context: PlaybackContext | null }) {
  const player = useRef<HTMLElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const externalTrack = useRef<HTMLTrackElement>(null);
  const lastSaved = useRef(0);
  const controlsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handlingPlaybackError = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [nativeControls, setNativeControls] = useState(false);
  const [remotePlaybackAvailable, setRemotePlaybackAvailable] = useState(false);
  const [remotePlaybackState, setRemotePlaybackState] = useState<RemotePlaybackController["state"]>("disconnected");
  const [mediaSource, setMediaSource] = useState<string | null>(() => `/api/v1/acquisition/torbox/streams/${torrentId}/${fileId}`);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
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
      if (event.key === " " && event.target === document.body) { event.preventDefault(); const media = video.current; if (media?.paused) playVideo(media, () => { media.dispatchEvent(new Event("error")); }); else media?.pause(); }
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
    const mobilePlayback = window.matchMedia("(hover: none) and (pointer: coarse), (max-width: 820px)");
    const updatePlaybackMode = () => setNativeControls(mobilePlayback.matches);
    updatePlaybackMode();
    mobilePlayback.addEventListener("change", updatePlaybackMode);
    return () => mobilePlayback.removeEventListener("change", updatePlaybackMode);
  }, []);

  useEffect(() => {
    const media = video.current as RemotePlaybackVideo | null;
    if (!media) return;
    const remote = media.remote;
    let availabilityId: number | undefined;
    const updateRemoteState = () => setRemotePlaybackState(remote?.state || "disconnected");
    const updateAirPlayAvailability = (event: Event) => setRemotePlaybackAvailable((event as Event & { availability?: string }).availability === "available");
    if (remote) {
      setRemotePlaybackAvailable(true);
      for (const event of ["connecting", "connect", "disconnect"]) remote.addEventListener(event, updateRemoteState);
      remote.watchAvailability?.((available) => setRemotePlaybackAvailable(available)).then((id) => { availabilityId = id; }).catch(() => setRemotePlaybackAvailable(true));
    } else if (typeof media.webkitShowPlaybackTargetPicker === "function") {
      setRemotePlaybackAvailable(true);
    }
    media.addEventListener("webkitplaybacktargetavailabilitychanged", updateAirPlayAvailability);
    return () => {
      for (const event of ["connecting", "connect", "disconnect"]) remote?.removeEventListener(event, updateRemoteState);
      media.removeEventListener("webkitplaybacktargetavailabilitychanged", updateAirPlayAvailability);
      if (availabilityId !== undefined) void remote?.cancelWatchAvailability?.(availabilityId).catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (!context || !("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    session.metadata = new MediaMetadata({
      title: context.episodeName || context.name,
      artist: context.mediaType === "series" ? `${context.name} · ${seasonEpisode(context)}` : context.year || "Novi",
      album: "Novi",
      artwork: context.imageUrl ? [{ src: context.imageUrl }] : [],
    });
    const seekTo = (value: number) => {
      const media = video.current;
      if (!media || !Number.isFinite(value)) return;
      media.currentTime = Math.max(0, Math.min(media.duration || Number.MAX_SAFE_INTEGER, value));
      setCurrentTime(media.currentTime);
    };
    const handlers: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
      play: () => { const media = video.current; playVideo(media, () => { media?.dispatchEvent(new Event("error")); }); },
      pause: () => video.current?.pause(),
      seekbackward: (details) => seekTo((video.current?.currentTime || 0) - (details.seekOffset || 10)),
      seekforward: (details) => seekTo((video.current?.currentTime || 0) + (details.seekOffset || 10)),
      seekto: (details) => { if (typeof details.seekTime === "number") seekTo(details.seekTime); },
    };
    for (const [action, handler] of Object.entries(handlers)) {
      try { session.setActionHandler(action as MediaSessionAction, handler || null); } catch { /* Unsupported actions are optional. */ }
    }
    return () => {
      for (const action of Object.keys(handlers)) {
        try { session.setActionHandler(action as MediaSessionAction, null); } catch { /* Unsupported actions are optional. */ }
      }
      session.metadata = null;
    };
  }, [context]);

  useEffect(() => {
    if (!context) return;
    const controller = new AbortController();
    const parameters = new URLSearchParams({ torrentId, fileId, tvdbId: String(context.tvdbId), mediaType: context.mediaType, title: context.name });
    if (context.year) parameters.set("year", context.year);
    if (context.imdbId) parameters.set("imdbId", context.imdbId);
    if (Number.isInteger(context.seasonNumber)) parameters.set("season", String(context.seasonNumber));
    if (Number.isInteger(context.episodeNumber)) parameters.set("episode", String(context.episodeNumber));
    const trackUrl = `/api/v1/subtitles/english?${parameters}`;
    fetch(trackUrl, { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      if (!response.ok) { const problem = await response.json() as { detail?: string }; throw new Error(problem.detail || "English subtitles are unavailable."); }
      const provider = response.headers.get("x-novi-subtitle-cache") === "hit" ? "Novi cache" : response.headers.get("x-novi-subtitle-source") === "torbox-sidecar" ? "included with release" : response.headers.get("x-novi-subtitle-source") === "subdl" ? "SubDL" : response.headers.get("x-novi-subtitle-source") === "novi-cache" ? "Novi cache" : "OpenSubtitles";
      setSubtitle({ url: trackUrl, label: `English · ${provider}`, status: `English subtitles ready · ${provider}` });
    }).catch((error) => { if (!controller.signal.aborted) setSubtitle({ url: null, label: "English unavailable", status: error instanceof Error ? error.message : "English subtitles are unavailable." }); });
    return () => controller.abort();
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
    handlingPlaybackError.current = false;
    setPlaybackError(null);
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
    updateMediaSessionPosition(video.current.currentTime, mediaDuration, video.current.playbackRate);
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
  async function toggleFullscreen() {
    if (document.fullscreenElement && typeof document.exitFullscreen === "function") { await document.exitFullscreen(); return; }
    if (typeof player.current?.requestFullscreen === "function") { await player.current.requestFullscreen(); return; }
    const media = video.current as WebKitFullscreenVideo | null;
    if (media?.webkitDisplayingFullscreen && media.webkitExitFullscreen) { media.webkitExitFullscreen(); return; }
    media?.webkitEnterFullscreen?.();
  }
  async function chooseRemotePlayback() {
    const media = video.current as RemotePlaybackVideo | null;
    if (!media) return;
    if (media.remote) {
      try { await media.remote.prompt(); return; } catch { /* Safari uses its platform playback target picker. */ }
    }
    media.webkitShowPlaybackTargetPicker?.();
  }
  async function handlePlaybackError() {
    if (handlingPlaybackError.current) return;
    handlingPlaybackError.current = true;
    const media = video.current;
    if (media) { media.pause(); media.removeAttribute("src"); media.load(); }
    setMediaSource(null);
    setWaiting(false);
    let detail = "This release uses a video or audio format that this device cannot play.";
    try {
      const response = await fetch(source, { headers: { range: "bytes=0-0" }, cache: "no-store" });
      if (!response.ok) {
        const problem = await response.json() as { detail?: string };
        detail = problem.detail || "The video source is temporarily unavailable.";
      } else {
        await response.body?.cancel();
      }
    } catch { detail = "The video source could not be reached."; }
    setPlaybackError(detail);
  }
  function retryPlayback() {
    handlingPlaybackError.current = false;
    setPlaybackError(null);
    setWaiting(true);
    setMediaSource(source);
  }

  const primaryTitle = context?.name || "Novi playback";
  const secondaryTitle = context?.mediaType === "series" ? `${seasonEpisode(context)}${context.episodeName ? ` · ${context.episodeName}` : ""}` : context?.year || "Now playing";

  return <main className={styles.page}>
    <section ref={player} className={styles.player} onPointerMove={revealControls} onPointerDown={revealControls} onMouseLeave={() => playing && !subtitlesOpen && setControlsVisible(false)}>
      {/* Subtitle availability is dynamic; the track is mounted and explicitly activated when discovery completes. */}
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <video ref={video} autoPlay playsInline controls={nativeControls} disableRemotePlayback={false} preload="metadata" data-mobile-native-controls="enabled" data-remote-playback="allowed" {...airPlayAttributes} src={mediaSource || undefined} onClick={nativeControls ? undefined : () => { if (video.current?.paused) playVideo(video.current, handlePlaybackError); else video.current?.pause(); }} onLoadedMetadata={loaded} onTimeUpdate={timeChanged} onError={() => void handlePlaybackError()} onPlay={() => { setPlaying(true); setControlsVisible(true); setWaiting(false); if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing"; }} onPause={() => { setPlaying(false); persist(); if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused"; }} onVolumeChange={() => { if (video.current) { setVolume(video.current.volume); setMuted(video.current.muted); } }} onWaiting={() => setWaiting(true)} onPlaying={() => setWaiting(false)} onEnded={() => { setPlaying(false); persist(true); revealControls(); if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "none"; }}>
        {subtitle.url ? <track key={subtitle.url} ref={externalTrack} kind="subtitles" src={subtitle.url} srcLang="en" label="Novi English" default={subtitleChoice === "english"} /> : null}
      </video>
      {waiting ? <div className={styles.spinner} role="status" aria-label="Buffering" /> : null}
      {playbackError ? <div className={styles.playbackError} role="alert"><strong>Playback unavailable</strong><span>{playbackError}</span><button type="button" onClick={retryPlayback}>Retry playback</button></div> : null}
      {nativeControls && remotePlaybackAvailable ? <button className={styles.mobileRemoteButton} type="button" onClick={() => void chooseRemotePlayback()} aria-label={remotePlaybackState === "connected" ? "Change AirPlay or cast device" : "AirPlay or cast to a device"} title="AirPlay or cast"><CastIcon connected={remotePlaybackState === "connected"} /></button> : null}
      {nativeControls ? <button className={styles.mobileCloseButton} type="button" onClick={closePlayer} aria-label="Close playback and return to details">×</button> : null}
      {!nativeControls ? <div className={`${styles.chrome} ${controlsVisible || !playing || subtitlesOpen ? styles.chromeVisible : ""}`}>
        <div className={styles.topBar}><div className={styles.titleBlock}><strong>{primaryTitle}</strong><span>{secondaryTitle}</span></div><button className={styles.closeButton} type="button" onClick={closePlayer} aria-label="Close playback and return to details">×</button></div>
        <div className={styles.centerControl}><button type="button" onClick={() => { if (video.current?.paused) playVideo(video.current, handlePlaybackError); else video.current?.pause(); }} aria-label={playing ? "Pause" : "Play"}><PlayerIcon name={playing ? "pause" : "play"} /></button></div>
        <div className={styles.bottomBar}>
          <input className={styles.seek} type="range" min="0" max={Math.max(duration, 0.01)} step="0.1" value={Math.min(currentTime, Math.max(duration, 0.01))} onChange={(event) => seek(Number(event.target.value))} aria-label="Playback position" style={{ "--progress": `${duration ? currentTime / duration * 100 : 0}%` } as React.CSSProperties} />
          <div className={styles.controlRow}>
            <button type="button" onClick={() => { if (video.current?.paused) playVideo(video.current, handlePlaybackError); else video.current?.pause(); }} aria-label={playing ? "Pause" : "Play"}><PlayerIcon name={playing ? "pause" : "play"} /></button>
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
      </div> : null}
    </section>
  </main>;
}

function playVideo(video: HTMLVideoElement | null, onFailure: () => void | Promise<void>) { if (video) void video.play().catch(() => void onFailure()); }
function updateMediaSessionPosition(position: number, duration: number, playbackRate: number) {
  if (!("mediaSession" in navigator) || typeof navigator.mediaSession.setPositionState !== "function" || !Number.isFinite(duration) || duration <= 0) return;
  try { navigator.mediaSession.setPositionState({ duration, playbackRate, position: Math.min(Math.max(position, 0), duration) }); } catch { /* Position state is an enhancement, not a playback requirement. */ }
}
function formatTime(value: number) { if (!Number.isFinite(value) || value < 0) return "0:00"; const total = Math.floor(value); const hours = Math.floor(total / 3600); const minutes = Math.floor(total % 3600 / 60); const seconds = String(total % 60).padStart(2, "0"); return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`; }
function seasonEpisode(context: PlaybackContext) { return Number.isInteger(context.seasonNumber) && Number.isInteger(context.episodeNumber) ? `S${context.seasonNumber} E${context.episodeNumber}` : "Episode"; }
function CastIcon({ connected }: { connected: boolean }) { return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18v3h3a3 3 0 0 0-3-3Zm0-5v2a6 6 0 0 1 6 6h2a8 8 0 0 0-8-8Zm0-4v2c5.52 0 10 4.48 10 10h2C15 14.37 9.63 9 3 9Zm3-6a3 3 0 0 0-3 3v4h2V6c0-.55.45-1 1-1h12c.55 0 1 .45 1 1v12c0 .55-.45 1-1 1h-2v2h2a3 3 0 0 0 3-3V6a3 3 0 0 0-3-3H6Z" fill="currentColor"/>{connected ? <circle cx="18" cy="6" r="3" fill="#40d47e"/> : null}</svg>; }
function PlayerIcon({ name }: { name: "play" | "pause" | "volume" | "muted" | "expand" | "collapse" }) {
  if (name === "play") return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 4 13 8-13 8z" /></svg>;
  if (name === "pause") return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h4v16H6zm8 0h4v16h-4z" /></svg>;
  if (name === "volume" || name === "muted") return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z" />{name === "volume" ? <><path d="M16 8c1.2 1 1.8 2.3 1.8 4S17.2 15 16 16" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M18.5 5.5c2 1.7 3 3.8 3 6.5s-1 4.8-3 6.5" fill="none" stroke="currentColor" strokeWidth="2" /></> : <path d="m16 9 5 6m0-6-5 6" fill="none" stroke="currentColor" strokeWidth="2" />} </svg>;
  const inward = name === "collapse";
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={inward ? "M9 3v6H3m12-6v6h6M9 21v-6H3m12 6v-6h6" : "M9 3H3v6m12-6h6v6M9 21H3v-6m12 6h6v-6"} fill="none" stroke="currentColor" strokeWidth="2" /></svg>;
}
