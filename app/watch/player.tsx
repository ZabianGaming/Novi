"use client";
import { useDeploymentCapabilities } from "../deployment-capabilities";
/* eslint-disable react-hooks/refs */
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore, type Ref } from "react";
import { standaloneCloseAction, type WatchPlaybackProps } from "./playback-target";
import { fetchWithTorBoxRetry } from "../torbox-retry";
import { PlaybackSessionRequestError, webPlaybackRequest } from "./session-request";
import { createPlayerClickActions, createTouchTapSeek } from "./click-actions";
import overlay from "./overlay.module.css";
import { attemptPlayback } from "./playback-start";
import { installPlaybackDiagnostics } from "./diagnostics";
import { avoidJitteryCodec } from "./codec-experience";
import { playbackStopHref } from "@/modules/playback/stop-href";
import { introMatchesTimeline, introSkipDecision, type IntroMarker } from "@/modules/playback/intro-markers";
import { resolutionLabel } from "@/modules/library/quality";
import { saveMyContentProgress } from "../my-content/progress-client";
import { playbackHref as episodeWatchHref, playbackKey, readPlaybackHistory, resumable, savePlaybackProgress, syncPlaybackHistory,currentResumeGeneration, type PlaybackContext } from "../playback-history";
import { measuredWebDeviceForPlayback } from "../client-device";
import { acquireWatch, contextFor, type EpisodeActionTarget } from "../acquisition-client";
import { NextEpisode } from "./next-episode";
import { inNextEpisodeWindow } from "./episode-end";
import { attachViewingTracker, createViewingTracker } from "../viewing-history-client";
import styles from "./watch.module.css";
import { TvPlayerControls, type TvPlayerMenu } from "../tv/player-controls";
import { readTvMode, subscribeTvMode } from "../tv/mode";
import { SettingsIcon } from "../settings-icon";
import { findSdrPlayback, findCompatibleDirectPlayback, type SdrPlayback } from "./sdr-recovery";
import { DirectCopyRecovery, DirectDeliveryRecovery, PreparedDirectLink, isDirectFormatError, refreshDirectDelivery } from "./direct-delivery";
import { StartupRecovery } from "./startup-recovery";
import { observePlaybackTimeline, playbackTimeline, seekPlayback } from "./timeline";
import { useDeliveryRenewal, useEnglishSubtitles, useSessionHeartbeat } from "./session-effects";
import { captionTrackMode, cueTextAt } from "./captions";
import { createScrubber } from "./scrub";
import { sheetDragDismisses, sheetDragOffset } from "./sheet-drag";
import { reportClientError } from "../client-errors";

type PlaybackStream = { index:number; codec:string; language:string|null; title:string|null; channels:number|null; isDefault:boolean };
type QualityChoice = "auto" | "original" | number;
/** The file's own resolution as reported by the server (probe, provider metadata or name). */
type SourceVideo = { label:string; width:number|null; height:number|null; basis:"probe"|"name" };
type EpisodeMarkers = { intro?: IntroMarker };
type SessionDelivery = { providerStreaming?: boolean; videoCodecHint?:string|null; delivery?:"torbox-direct"|"novi"; refreshAfterSeconds?:number; requiresVideoTranscode?:boolean; replacement?:SdrPlayback; sourceId?:string; durationSeconds?:number|null; episodeMarkers?:EpisodeMarkers; id:string|null; url:string; compatible:boolean; method:string; audioStreams:PlaybackStream[]; selectedAudioStreamIndex:number|null; qualityOptions:QualityChoice[]; quality:QualityChoice; sourceVideo?:SourceVideo|null };
type WebKitFullscreenVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void; webkitExitFullscreen?: () => void; webkitDisplayingFullscreen?: boolean };

export type NoviPlayerHandle = { prime(): void };
export function NoviPlayer({ torrentId, webId, fileId, title, assetId, canonicalItemId, sourceId: initialSourceId, sourceHref, fallbackHlsHref, preferCompatibleDelivery = false, manualPlayback = false, resumeFromStart = false, resumeSource = false, resumePositionSeconds, returnHref, torboxDirectStreamingEnabled = true, context, pending = false, pendingMessage, onClose, playbackHref, registeredDeviceId, playerHandle, onPreparationState, onEpisodeAdvance }: WatchPlaybackProps & { registeredDeviceId?: string; pending?: boolean; pendingMessage?: string; onClose?: () => void; playbackHref?: string; playerHandle?: Ref<NoviPlayerHandle>; onPreparationState?: (message: string, ready: boolean) => void; onEpisodeAdvance?: (href: string, props: WatchPlaybackProps) => void }) {
  const { noviDelivery } = useDeploymentCapabilities();
  if (!noviDelivery) torboxDirectStreamingEnabled = true;
  const player = useRef<HTMLElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const introButton = useRef<HTMLButtonElement | null>(null);
  const bindIntroButton = useCallback((button: HTMLButtonElement | null) => {
    const previous = introButton.current;
    introButton.current = button;
    if (!button && previous && document.activeElement === previous) {
      queueMicrotask(() => {
        if (document.activeElement !== document.body || !player.current?.isConnected) return;
        player.current.querySelector<HTMLElement>('[data-player-primary], [data-tv-surface]')?.focus({ preventScroll: true });
      });
    }
  }, []);
  // Decoded output size; it follows conversion and quality choices, so it is shown apart from the file's resolution.
  const [playingSize, setPlayingSize] = useState<{ width:number; height:number } | null>(null);
  useEffect(() => {
    const media = video.current; if (!media) return;
    const update = () => setPlayingSize(media.videoWidth && media.videoHeight ? { width: media.videoWidth, height: media.videoHeight } : null);
    update(); media.addEventListener("loadedmetadata", update); media.addEventListener("resize", update); media.addEventListener("emptied", update);
    return () => { media.removeEventListener("loadedmetadata", update); media.removeEventListener("resize", update); media.removeEventListener("emptied", update); };
  }, []);
  const resumeEpoch=useRef<number|null>(null);
  useEffect(()=>{if(context&&resumeEpoch.current===null)resumeEpoch.current=currentResumeGeneration(playbackKey(context));},[context]);
  useEffect(() => {
    if (!context || !video.current) return;
    return attachViewingTracker(video.current, createViewingTracker(context, { restart: resumeFromStart }));
  }, [context, resumeFromStart]);
  const externalTrack = useRef<HTMLTrackElement>(null);
  const lastSaved = useRef(0);
  const detachDelivery = useRef<(() => void) | null>(null);
  const stopTarget = useRef<string | null>(null);
  const controlsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionRequest = useRef<AbortController | null>(null);
  const nextRequest = useRef<AbortController | null>(null);
  const episodeAdvanced = useRef(false);
  const pendingSeek = useRef<number | null>(null);
  const playbackPosition = useRef(0);
  const startupRecovery = useRef(new StartupRecovery());
  const compatibilityAttempted = useRef(false);
  const routeThroughNovi = useRef(!torboxDirectStreamingEnabled);
  const providerConversionTried = useRef(new Set<string>());
  const providerConversionPending = useRef(false);
  const directCopyRecovery = useRef(new DirectCopyRecovery());
  const directReplacementRequest = useRef<AbortController | null>(null);
  const selectedDirectReplacement = useRef<SdrPlayback | undefined>(undefined);
  const versionSwitchPending = useRef(false);
  const [switchingVersion, setSwitchingVersion] = useState(false);
  const recoverDirectCopy = useRef<(failedSourceId?: string | null) => boolean>(() => false);
  const directRecovery = useRef(new DirectDeliveryRecovery());
  const directRefreshRequest = useRef<AbortController | null>(null);
  const directRefreshRequired = useRef(false);
  const preparedDirectLink = useRef(new PreparedDirectLink());
  const nextDirectRefresh = useRef<{ sessionId: string; seconds: number } | null>(null);
  const pendingPaused = useRef(false);
  const [offerNoviFallback, setOfferNoviFallback] = useState(false);
  const sdrFallbackAttempted = useRef(false);
  const retrySession = useRef<() => void>(() => undefined);
  const needsPlayGesture = useRef(false);
  const surfacePointerType = useRef("mouse");
  const learnPlaybackProblem = useRef<() => void>(() => undefined);
  const reportDiagnostic = useRef<(event: string, detail?: Record<string, unknown>) => void>(() => undefined);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [nativeVideoFullscreen, setNativeVideoFullscreen] = useState(false);
  const [captionText, setCaptionText] = useState("");
  const nativeControls = false;
  const tvControls=useSyncExternalStore(subscribeTvMode,readTvMode,()=>false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [subtitlesOpen, setSubtitlesOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsPanel, setSettingsPanel] = useState<"main" | "speed" | "fit" | "quality" | "information">("main");
  // Overlay redesign: Audio & Subtitles sheet tab, speed, fit, screen lock, double-tap feedback.
  const [mediaTab, setMediaTab] = useState<"audio" | "subtitles">("subtitles");
  const [playbackRate, setPlaybackRate] = useState(1);
  const [fit, setFit] = useState<"contain" | "cover" | "fill">("contain");
  const [locked, setLocked] = useState(false);
  const [lockHint, setLockHint] = useState(false);
  const lockHintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [seekIndicator, setSeekIndicator] = useState<{ side: -1 | 1; seconds: number; key: number } | null>(null);
  const seekIndicatorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [castAvailable, setCastAvailable] = useState(false);
  const lockedRef = useRef(false);
  useEffect(() => { lockedRef.current = locked; }, [locked]);
  const [preview, setPreview] = useState<{ time: number; left: number } | null>(null);
  // Live scrubbing: the drag position while the seek bar is held (see ./scrub).
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const seekRef = useRef<(value: number) => boolean>(() => false);
  const [scrubber] = useState(() => createScrubber({ commit: value => seekRef.current(value) }));
  const [subtitleChoice, setSubtitleChoice] = useState<"english" | "off">("english");
  const [compatibleOverride, setCompatibleDelivery] = useState<boolean | null>(null);
  const compatibleDelivery = compatibleOverride ?? preferCompatibleDelivery;
  const [sessionDelivery, setSessionDelivery] = useState<SessionDelivery | null>(null);
  const sessionDeliveryRef = useRef<SessionDelivery | null>(null);
  sessionDeliveryRef.current = sessionDelivery;
  const [deliveryRevision, setDeliveryRevision] = useState(0);
  const [renewalRevision, setRenewalRevision] = useState(0);
  const [renewalRetry, setRenewalRetry] = useState(false);
  const [playbackNotice, setPlaybackNotice] = useState<string | null>(null);
  const source = sourceHref || `/api/v1/acquisition/torbox/streams/${torrentId}/${fileId}`;
  const activeTorrentId = sessionDelivery?.replacement ? sessionDelivery.replacement.torrentId : torrentId;
  const activeFileId = sessionDelivery?.replacement ? sessionDelivery.replacement.fileId : fileId;
  const activeAssetId = sessionDelivery?.replacement ? sessionDelivery.replacement.assetId : assetId;
  const backHref = context ? `/title/${context.mediaType}/${context.tvdbId}` : returnHref ?? (webId ? "/my-content" : "/");
  // What a playback failure is recorded against in Settings > Diagnostics.
  const failureSubject = useRef<string | null>(null);
  failureSubject.current = context ? `${context.mediaType}:${context.tvdbId}${context.mediaType === "series" && context.seasonNumber != null ? `:s${context.seasonNumber}:e${context.episodeNumber}` : ""}` : webId ? `my-content:${webId}` : null;
  const reportPlaybackFailure = useCallback((code: string, message: string) => {
    reportClientError({ code, category: "playback", severity: "error", message, subject: failureSubject.current });
  }, []);

  useImperativeHandle(playerHandle, () => ({ prime() {
    // Must execute inside the original Watch button event, before acquisition awaits.
    // Safari grants permission to this exact element; assigning its real source later
    // may interrupt this pending promise but retains that permission.
    if (video.current) void attemptPlayback(video.current);
  } }), []);

  const startPlayback = useCallback(async (isCurrent: () => boolean = () => true) => {
    const media = video.current; if (!media || pending) return;
    pendingPaused.current = false;
    const result = await attemptPlayback(media);
    if (!isCurrent() || video.current !== media || startupRecovery.current.terminal) return;
    reportDiagnostic.current(`play-${result}`);
    if (result === "blocked") {
      needsPlayGesture.current = true;
      setPlaying(false); setWaiting(false); setControlsVisible(true);
      setPlaybackNotice("Tap Play to start playback.");
    } else if (result === "failed") {
      setWaiting(false); setControlsVisible(true);
      setPlaybackNotice("Playback could not start. Try Play again.");
      reportPlaybackFailure("web.playback_start_failed", "Playback could not start.");
    }
  }, [pending, reportPlaybackFailure]);

  const togglePlayback = useCallback(() => {
    const media = video.current; if (!media) return;
    if (startupRecovery.current.terminal) { directRecovery.current = new DirectDeliveryRecovery(); if (canonicalItemId) { setWaiting(true); setPlaybackNotice("Preparing playback again…"); retrySession.current(); } else { startupRecovery.current = new StartupRecovery(); setDeliveryRevision(value => value + 1); } return; }
    if (media.paused) { needsPlayGesture.current = false; void startPlayback(); }
    else media.pause();
  }, [startPlayback, canonicalItemId]);

  const openSession = useCallback(async (quality:QualityChoice="auto", audioStreamIndex:number|null=null, initial=false, forceVideo=false, preservePaused=true, chooseDirectCopy=false, rejectCurrent=false, forceProviderStreaming=false) => {
    if (!canonicalItemId) return;
    if (directReplacementRequest.current && !directReplacementRequest.current.signal.aborted) return;
    forceProviderStreaming ||= !initial && !chooseDirectCopy && Boolean(sessionDeliveryRef.current?.providerStreaming || providerConversionTried.current.has(sessionDeliveryRef.current?.sourceId ?? ""));
    providerConversionPending.current = forceProviderStreaming;
    if (!chooseDirectCopy && versionSwitchPending.current) { versionSwitchPending.current = false; setSwitchingVersion(false); }
    directRefreshRequest.current?.abort(); directRefreshRequest.current = null;
    preparedDirectLink.current.clear(); nextDirectRefresh.current = null;
    forceVideo ||= !initial && sessionDeliveryRef.current?.requiresVideoTranscode === true;
    sessionRequest.current?.abort(); const controller = new AbortController(); sessionRequest.current = controller;
    if (chooseDirectCopy) directReplacementRequest.current = controller;
    const active = sessionDeliveryRef.current;
    let replacement = initial ? undefined : selectedDirectReplacement.current ?? active?.replacement;
    let sourceId = initial ? initialSourceId : replacement?.sourceId ?? active?.sourceId ?? initialSourceId;
    try {
      const registerPlaybackDevice = async () => {
        const device = await measuredWebDeviceForPlayback();
        const registration = await fetch("/api/v1/devices/register", { method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify(device), signal:controller.signal });
        if (!registration.ok) { const problem = await registration.json().catch(() => null) as { detail?: unknown } | null; throw new PlaybackSessionRequestError(registration.status, problem?.detail); }
        return device.id;
      };
      let reusedRegistration = Boolean(initial && registeredDeviceId);
      let deviceId = (initial && registeredDeviceId) || await registerPlaybackDevice();
      const current = sessionDeliveryRef.current;
      if(initial&&context){await syncPlaybackHistory();resumeEpoch.current=currentResumeGeneration(playbackKey(context));}
      const saved = context && !resumeFromStart ? readPlaybackHistory().find((item)=>item.key===playbackKey(context)) : null;
      // Capture before releasing the failed source, which resets the media clock.
      const startPositionSeconds = initial ? (resumeFromStart ? 0 : (resumeEpoch.current??0)>0 ? (saved?.completed?0:saved?.positionSeconds??0) : resumePositionSeconds ?? (saved?.completed ? 0 : saved?.positionSeconds ?? 0)) : (pendingSeek.current ?? (video.current?.error ? playbackPosition.current : video.current?.currentTime) ?? 0);
      pendingPaused.current = preservePaused && !initial && !video.current?.error && Boolean(video.current?.paused);
      pendingSeek.current=startPositionSeconds;
      setOfferNoviFallback(false);
      const stopCurrent = async () => {
        if (!stopTarget.current) return;
        const previous = stopTarget.current; stopTarget.current = null;
        try {
          const stopped = await fetch(previous, { method: "DELETE", signal: controller.signal });
          if (!stopped.ok) throw new PlaybackSessionRequestError(stopped.status, "Novi could not release the failed stream. Wait a moment and try again.");
          video.current?.pause(); detachDelivery.current?.();
          video.current?.removeAttribute("src"); video.current?.load();
        } catch (error) { stopTarget.current = previous; throw error; }
      };
      if (forceVideo) await stopCurrent();
      type SessionResponse = {providerStreaming?:boolean;videoCodecHint?:string|null;delivery?:"torbox-direct"|"novi";refreshAfterSeconds?:number;selectedSourceId?:string;durationSeconds?:number|null;episodeMarkers?:EpisodeMarkers;playSessionId:string;method:string;streamUrl:string|null;masterPlaylistUrl:string|null;audioStreams:PlaybackStream[];selectedAudioStreamIndex:number|null;qualityOptions:QualityChoice[];sourceVideo?:SourceVideo|null};
      if (chooseDirectCopy && manualPlayback) throw new Error("This is an exact saved-file selection. Close the player and select another version to change files.");
      if (chooseDirectCopy && context) {
        routeThroughNovi.current = false;
        await stopCurrent();
        setWaiting(true); setPlaybackNotice("Finding a compatible copy to stream directly from TorBox…");
        replacement = await findCompatibleDirectPlayback(context, directCopyRecovery.current.latestSourceId(), current?.durationSeconds, message => { if (!controller.signal.aborted) setPlaybackNotice(message); }, controller.signal, startPositionSeconds, directCopyRecovery.current.exclusions(), rejectCurrent);
        if (controller.signal.aborted) return;
        selectedDirectReplacement.current = replacement;
        sourceId = replacement.sourceId;
        forceVideo = false;
      }
      const requestDelivery = async (sourceId: string | undefined | null, audio: number | null, compatible: boolean): Promise<SessionResponse> => {
        const response = await fetchWithTorBoxRetry(`/api/v1/items/${encodeURIComponent(canonicalItemId)}/playback-info`, { method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({ ...webPlaybackRequest(deviceId, startPositionSeconds, quality, audio), ...(manualPlayback ? { manualPlayback: true } : {}), ...(forceProviderStreaming ? { providerStreaming: true } : {}), resumeSource:resumeSource || Boolean(replacement), delivery: routeThroughNovi.current || !torboxDirectStreamingEnabled ? "novi" : "torbox-direct", ...(sourceId ? { sourceId } : {}), ...(compatible ? { allowVideoStreamCopy: false, allowDirectPlay: false } : {}) }), signal:controller.signal }, message => { if (!controller.signal.aborted) { setWaiting(true); setPlaybackNotice(message); } }, { retryTransport: true });
        if (!response.ok) {
          const problem = await response.json().catch(() => null) as { type?: unknown; detail?: unknown; reasons?: unknown } | null;
          if (reusedRegistration && response.status === 403 && problem?.type === "https://novi.local/problems/device_not_registered") {
            reusedRegistration = false;
            deviceId = await registerPlaybackDevice();
            return requestDelivery(sourceId, audio, compatible);
          }
          throw new PlaybackSessionRequestError(response.status, problem?.detail, problem?.reasons, problem?.type);
        }
        return response.json() as Promise<SessionResponse>;
      };
      let value: SessionResponse;
      try { value = await requestDelivery(sourceId, audioStreamIndex, forceVideo); }
      catch (error) {
        if (manualPlayback || !routeThroughNovi.current || !(error instanceof PlaybackSessionRequestError) || !error.needsSdrReplacement || !context || sdrFallbackAttempted.current) throw error;
        sdrFallbackAttempted.current = true;
        setWaiting(true); setPlaybackNotice("This HDR copy cannot play here. Finding an SDR copy…");
        await stopCurrent();
        replacement = await findSdrPlayback(context, sourceId ?? undefined, current?.durationSeconds, message => { if (!controller.signal.aborted) setPlaybackNotice(message); }, controller.signal, current?.replacement?.assetId ?? assetId);
        selectedDirectReplacement.current = undefined;
        // Audio stream numbers belong to a file, so use the new copy's default.
        forceVideo = true;
        value = await requestDelivery(replacement.sourceId, null, true);
      }
      if (controller.signal.aborted) { void fetch(`/api/v1/playback/sessions/${encodeURIComponent(value.playSessionId)}`, { method: "DELETE", keepalive: true }).catch(() => undefined); return; }
      if (value.delivery === "novi") routeThroughNovi.current = true;
      const url=value.streamUrl||value.masterPlaylistUrl;if(!url)throw new Error("Session delivery URL is missing.");
      const previous=stopTarget.current; stopTarget.current=null;
      startupRecovery.current = new StartupRecovery();
      setSessionDelivery({providerStreaming:value.providerStreaming,videoCodecHint:value.videoCodecHint,delivery:value.delivery,refreshAfterSeconds:value.refreshAfterSeconds,requiresVideoTranscode:forceVideo,replacement,sourceId:value.selectedSourceId ?? replacement?.sourceId ?? sourceId ?? undefined,durationSeconds:value.durationSeconds,episodeMarkers:value.episodeMarkers,id:value.playSessionId,url,compatible:Boolean(value.masterPlaylistUrl),method:value.method,audioStreams:value.audioStreams,selectedAudioStreamIndex:value.selectedAudioStreamIndex,qualityOptions:value.qualityOptions,quality,sourceVideo:value.sourceVideo??null});
      setCompatibleDelivery(Boolean(value.masterPlaylistUrl)); setWaiting(true); setSettingsOpen(false);
      if(previous)void fetch(previous,{method:"DELETE",keepalive:true}).catch(()=>undefined);
    } catch (error) {
      if (forceProviderStreaming && sessionRequest.current === controller) providerConversionPending.current = false;
      if (controller.signal.aborted) return;
      if (error instanceof PlaybackSessionRequestError && error.needsDirectReplacement) {
        if (directReplacementRequest.current === controller) directReplacementRequest.current = null;
        if (recoverDirectCopy.current(sourceId)) return;
      }
      if (forceVideo || sdrFallbackAttempted.current || startupRecovery.current.terminal || error instanceof PlaybackSessionRequestError && !error.canUseCompatibilityFallback) {
        startupRecovery.current.fail(); video.current?.pause(); setPlaying(false);
        if (!assetId && !routeThroughNovi.current && (!(error instanceof PlaybackSessionRequestError) || error.status !== 401 && error.status !== 403)) setOfferNoviFallback(true);
        setWaiting(false); setControlsVisible(true); setPlaybackNotice(error instanceof Error ? error.message : "Compatible playback could not start."); return;
      }
      if (!assetId && !routeThroughNovi.current) { startupRecovery.current.fail(); setOfferNoviFallback(true); setWaiting(false); setControlsVisible(true); setPlaybackNotice(error instanceof Error ? error.message : "Direct playback is unavailable."); return; }
      if(initial && noviDelivery)setSessionDelivery({id:null,url:preferCompatibleDelivery&&fallbackHlsHref?fallbackHlsHref:source,compatible:preferCompatibleDelivery,method:"compatibility",audioStreams:[],selectedAudioStreamIndex:null,qualityOptions:["auto","original"],quality:"auto"});
    } finally {
      if (directReplacementRequest.current === controller) directReplacementRequest.current = null;
      if (forceProviderStreaming && sessionRequest.current === controller) providerConversionPending.current = false;
      if (chooseDirectCopy && sessionRequest.current === controller) { versionSwitchPending.current = false; setSwitchingVersion(false); }
    }
  },[noviDelivery,assetId,canonicalItemId,initialSourceId,context,fallbackHlsHref,preferCompatibleDelivery,manualPlayback,resumeFromStart,resumeSource,resumePositionSeconds,torboxDirectStreamingEnabled,source,registeredDeviceId]);

  retrySession.current = () => { if (!selectedDirectReplacement.current) directCopyRecovery.current = new DirectCopyRecovery(); const current = sessionDeliveryRef.current; if (!current?.replacement) sdrFallbackAttempted.current = false; void openSession(current?.quality ?? "auto", current?.selectedAudioStreamIndex ?? null, false, compatibilityAttempted.current); };

  const openInitialSession = useRef(openSession);
  openInitialSession.current = openSession;
  useEffect(() => {
    if (pending || !canonicalItemId) return;
    let cancelled = false;
    routeThroughNovi.current = !torboxDirectStreamingEnabled;
    selectedDirectReplacement.current = undefined;
    startupRecovery.current = new StartupRecovery(); compatibilityAttempted.current = false; sdrFallbackAttempted.current = false; directCopyRecovery.current = new DirectCopyRecovery();
    queueMicrotask(() => { if (!cancelled) void openInitialSession.current("auto", null, true); });
    return () => { cancelled = true; sessionRequest.current?.abort(); };
  }, [canonicalItemId, initialSourceId, source, pending, torboxDirectStreamingEnabled, manualPlayback, resumeFromStart, resumeSource, resumePositionSeconds]);

  useEffect(() => {
    if (pending) return;
    // A preparation failure must also reveal its actionable error/fallback UI.
    // Do not strand the title's spinner when there is no playable delivery.
    const ready = Boolean(sessionDelivery) || startupRecovery.current.terminal || !canonicalItemId;
    onPreparationState?.(playbackNotice || "Preparing playback for this device…", ready);
  }, [canonicalItemId, onPreparationState, pending, playbackNotice, sessionDelivery]);

  const offerFallback = useCallback((searchForCopy = false) => {
    if (searchForCopy && recoverDirectCopy.current()) return;
    startupRecovery.current.fail(); video.current?.pause();
    setPlaying(false); setWaiting(false); setControlsVisible(true); setOfferNoviFallback(true);
    setPlaybackNotice("Direct playback could not connect or this file is unsupported on your device.");
    reportPlaybackFailure("web.playback_direct_failed", "Direct playback could not connect or the file is unsupported on this device.");
  }, [reportPlaybackFailure]);

  const refreshDirect = useCallback(async (required = true) => {
    const current = sessionDeliveryRef.current;
    if (routeThroughNovi.current || current?.delivery !== "torbox-direct" || !current.id) return;
    if (directRefreshRequest.current) { directRefreshRequired.current ||= required; return; }
    directRefreshRequired.current = required;
    const controller = new AbortController(); directRefreshRequest.current = controller;
    try {
      const standby = required ? preparedDirectLink.current.take(current.id) : null;
      if (!standby) reportDiagnostic.current("link-refresh-start", { required });
      const value = standby ?? await refreshDirectDelivery(current.id, controller.signal);
      if (controller.signal.aborted || routeThroughNovi.current || sessionDeliveryRef.current?.id !== current.id) return;
      nextDirectRefresh.current = { sessionId: current.id, seconds: value.refreshAfterSeconds };
      if (directRefreshRequired.current) {
        // Switch only after an actual connection failure, preserving the clock.
        preparedDirectLink.current.clear();
        const media = video.current;
        pendingSeek.current = pendingSeek.current ?? (media?.error ? playbackPosition.current : media?.currentTime) ?? 0;
        pendingPaused.current = !media?.error && Boolean(media?.paused);
        reportDiagnostic.current("link-activated");
        setSessionDelivery(previous => previous?.id === current.id ? { ...previous, ...value } : previous);
      } else {
        // Updating SessionDelivery would rerun the attachment effect and rebuffer.
        preparedDirectLink.current.remember(current.id, value);
        reportDiagnostic.current("link-prepared");
      }
      setRenewalRetry(false); setRenewalRevision(revision => revision + 1);
    } catch {
      if (!controller.signal.aborted && !routeThroughNovi.current && sessionDeliveryRef.current?.id === current.id) {
        reportDiagnostic.current("link-refresh-failed", { required: directRefreshRequired.current });
        if (directRefreshRequired.current) offerFallback(false);
        else { setRenewalRetry(true); setRenewalRevision(revision => revision + 1); }
      }
    }
    finally { if (directRefreshRequest.current === controller) directRefreshRequest.current = null; }
  }, [offerFallback]);

  recoverDirectCopy.current = (failedSourceId) => {
    if (routeThroughNovi.current || !torboxDirectStreamingEnabled || assetId || !canonicalItemId) return false;
    const current = sessionDeliveryRef.current;
    const sameSource = current?.sourceId;
    if (providerConversionPending.current || directReplacementRequest.current && !directReplacementRequest.current.signal.aborted) return true;
    const failed = failedSourceId ?? sameSource ?? initialSourceId;
    const selected = selectedDirectReplacement.current;
    if (selected && selected.sourceId !== failed && failed === directCopyRecovery.current.latestSourceId()) return true;
    // TorBox conversion works for any TorBox file, including My Content videos (no catalog title).
    if (!failedSourceId && sameSource && current?.method === "direct-play" && !current.providerStreaming && !providerConversionTried.current.has(sameSource)) {
      providerConversionTried.current.add(sameSource);
      providerConversionPending.current = true;
      directRefreshRequest.current?.abort(); directRefreshRequest.current = null;
      reportDiagnostic.current("provider-conversion");
      setWaiting(true); setPlaybackNotice("Preparing a compatible TorBox stream from this same file…");
      void openSession(current.quality, current.selectedAudioStreamIndex, false, false, true, false, false, true);
      return true;
    }
    // Finding a different copy needs a catalog title to search for.
    if (manualPlayback) return false;
    if (!context) return false;
    if (!directCopyRecovery.current.reject(failed)) return false;
    if (selectedDirectReplacement.current?.sourceId === failed) selectedDirectReplacement.current = undefined;
    directRefreshRequest.current?.abort(); directRefreshRequest.current = null;
    directRecovery.current = new DirectDeliveryRecovery();
    startupRecovery.current.fail(); video.current?.pause(); setPlaying(false);
    setOfferNoviFallback(false); setWaiting(true);
    setPlaybackNotice("Finding a compatible copy to stream directly from TorBox…");
    void openSession("auto", null, false, false, false, true);
    return true;
  };

  const useNoviDelivery = useCallback(() => {
    const preservePaused = !startupRecovery.current.terminal;
    if (!noviDelivery) return;
    routeThroughNovi.current = true; directRefreshRequest.current?.abort(); directRefreshRequest.current = null;
    setOfferNoviFallback(false); setWaiting(true); setPlaybackNotice("Preparing playback through Novi…");
    const current = sessionDeliveryRef.current;
    if (canonicalItemId) void openSession(current?.quality ?? "auto", null, false, false, preservePaused);
    else { startupRecovery.current = new StartupRecovery(); setSessionDelivery({ id:null, url:preferCompatibleDelivery && fallbackHlsHref ? fallbackHlsHref : source, compatible:preferCompatibleDelivery, method:"compatibility", delivery:"novi", audioStreams:[], selectedAudioStreamIndex:null, qualityOptions:["auto","original"], quality:"auto" }); }
  }, [noviDelivery, canonicalItemId, fallbackHlsHref, openSession, preferCompatibleDelivery, source]);

  useDeliveryRenewal(sessionDelivery, nextDirectRefresh, renewalRevision, renewalRetry, refreshDirect, setSessionDelivery);
  useEffect(() => {
    const media = video.current; const id = sessionDelivery?.id;
    if (!media || !id || pending) return;
    const learn = () => {
      const current = sessionDeliveryRef.current;
      if (current?.id === id && current.delivery === "torbox-direct") avoidJitteryCodec(current.videoCodecHint);
    };
    const diagnostics = installPlaybackDiagnostics(media, id, fetch, learn);
    reportDiagnostic.current = diagnostics.record;
    learnPlaybackProblem.current = () => { if (diagnostics.hasHeavyFrameDrops()) learn(); };
    return () => { diagnostics.dispose(); learnPlaybackProblem.current = () => undefined; reportDiagnostic.current = () => undefined; };
  }, [sessionDelivery?.id, pending]);

  useEffect(() => {
    const media = video.current; if (!media || pending) return;
    let cancelled = false; let switching = false; let destroy: (() => void) | null = null; let restartTimer: ReturnType<typeof setTimeout> | null = null;
    if (canonicalItemId && !sessionDelivery) return;
    if (!assetId && !canonicalItemId && !routeThroughNovi.current) {
      queueMicrotask(() => { if (!cancelled) offerFallback(); }); return;
    }
    needsPlayGesture.current = false;
    const activeSource = sessionDelivery?.url ?? (compatibleDelivery && fallbackHlsHref ? fallbackHlsHref : source);
    const retryDelivery = (reason: string) => {
      if (cancelled || switching || restartTimer || startupRecovery.current.terminal) return;
      if (sessionDelivery?.delivery === "torbox-direct") {
        switching = true;
        if (directRecovery.current.retry()) { setWaiting(true); setPlaybackNotice("Refreshing the direct playback link…"); void refreshDirect(); }
        else offerFallback();
        return;
      }
      pendingSeek.current = pendingSeek.current ?? media.currentTime;
      const delayMs = startupRecovery.current.nextDelay();
      if (delayMs === null) { media.pause(); setPlaying(false); setWaiting(false); setControlsVisible(true); setPlaybackNotice("Novi could not decode or load this stream. Try Play again or choose another quality."); reportPlaybackFailure("web.playback_stream_failed", "Novi could not decode or load this stream."); return; }
      setWaiting(true); setPlaybackNotice(reason);
      restartTimer = setTimeout(() => { if (!cancelled) setDeliveryRevision((value) => value + 1); }, delayMs);
    };
    queueMicrotask(() => { if (!cancelled && !startupRecovery.current.terminal) { setWaiting(true); setPlaybackNotice(startupRecovery.current.attempts ? "Reconnecting to the stream…" : "Buffering…"); } });
    const startupWatchdog = setTimeout(() => { if (!cancelled && !needsPlayGesture.current && !startupRecovery.current.terminal && media.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) retryDelivery("The stream is still preparing. Reconnecting…"); }, 25_000);
    startupRecovery.current.beginAttempt();
    const isHls = /\.m3u8(?:\?|$)/i.test(activeSource);
    if (!isHls || media.canPlayType("application/vnd.apple.mpegurl")) {
      media.src = activeSource; media.load(); if (!pendingPaused.current) void startPlayback(() => !cancelled);
      const nativeError = () => {
        if (cancelled || switching || startupRecovery.current.terminal) return;
        if (isDirectFormatError(media.error?.code) && sessionDelivery?.delivery === "torbox-direct") {
          switching = true;
          if (!recoverDirectCopy.current()) offerFallback(false);
          return;
        }
        if ([3, 4].includes(media.error?.code ?? 0) && sessionDelivery?.delivery !== "torbox-direct" && canonicalItemId && sessionDelivery?.id && sessionDelivery.method !== "video-transcode" && !compatibilityAttempted.current) {
          compatibilityAttempted.current = true; switching = true;
          clearTimeout(startupWatchdog); if (restartTimer) clearTimeout(restartTimer);
          setWaiting(true); setPlaybackNotice("Preparing compatible video playback…");
          void openSession(sessionDelivery.quality, sessionDelivery.selectedAudioStreamIndex, false, true);
          return;
        }
        retryDelivery("The stream was not ready. Reconnecting…");
      }; media.addEventListener("error", nativeError, { once: true });
      destroy = () => media.removeEventListener("error", nativeError); detachDelivery.current = destroy;
      return () => { cancelled = true; clearTimeout(startupWatchdog); if (restartTimer) clearTimeout(restartTimer); destroy?.(); if (detachDelivery.current === destroy) detachDelivery.current = null; };
    }
    void import("hls.js").then(({ default: Hls }) => {
      if (cancelled) return;
      if (!Hls.isSupported()) { media.src = activeSource; media.load(); if (!pendingPaused.current) void startPlayback(() => !cancelled); return; }
      const hls = new Hls({ enableWorker: true, backBufferLength: 90, maxBufferLength: 30, startPosition: 0, manifestLoadingMaxRetry:12, manifestLoadingRetryDelay:750, manifestLoadingMaxRetryTimeout:8_000, levelLoadingMaxRetry:12, levelLoadingRetryDelay:750, levelLoadingMaxRetryTimeout:8_000, fragLoadingMaxRetry:10, fragLoadingRetryDelay:750 }); destroy = () => hls.destroy(); detachDelivery.current = destroy;
      hls.attachMedia(media);
      hls.on(Hls.Events.MEDIA_ATTACHED, () => { if (!cancelled) hls.loadSource(activeSource); });
      hls.on(Hls.Events.MANIFEST_PARSED, () => { if (!cancelled && !pendingPaused.current) { setPlaybackNotice("Starting playback…"); void startPlayback(() => !cancelled); } });
      hls.on(Hls.Events.ERROR, (_event, data) => { if (cancelled) return; reportDiagnostic.current("hls-error", { fatal: data.fatal, hlsType: data.type, hlsDetails: data.details }); if (!data.fatal) return; if (data.type === Hls.ErrorTypes.NETWORK_ERROR) retryDelivery("The stream is still preparing. Reconnecting…"); else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
        if (sessionDelivery?.delivery === "torbox-direct") {
          if (switching) return;
          switching = true;
          if (!recoverDirectCopy.current()) offerFallback(false);
        } else retryDelivery("The video could not be decoded. Reconnecting…");
      } else retryDelivery("Playback needs to reconnect…"); });
    });
    return () => { cancelled = true; clearTimeout(startupWatchdog); if (restartTimer) clearTimeout(restartTimer); destroy?.(); if (detachDelivery.current === destroy) detachDelivery.current = null; };
  }, [canonicalItemId, compatibleDelivery, deliveryRevision, fallbackHlsHref, sessionDelivery, source, startPlayback, pending, openSession, assetId, offerFallback, refreshDirect, reportPlaybackFailure]);

  useEffect(() => { stopTarget.current = sessionDelivery?.id ? `/api/v1/playback/sessions/${sessionDelivery.id}` : compatibleDelivery ? playbackStopHref(fallbackHlsHref) : null; }, [compatibleDelivery, fallbackHlsHref, sessionDelivery]);

  useSessionHeartbeat(video, sessionDelivery?.id, context?.mediaType === "series");

  /**
   * Stop pulling media and tell the server to stop producing it. Without this the
   * shared encoder keeps racing ahead of a viewer who already left. It reads only
   * refs, so one stable callback stays correct for the life of the player.
   */
  const releasePlayback = useCallback(() => {
    sessionRequest.current?.abort();
    directRefreshRequest.current?.abort();
    preparedDirectLink.current.clear(); nextDirectRefresh.current = null;
    video.current?.pause();
    detachDelivery.current?.();
    detachDelivery.current = null;
    video.current?.removeAttribute("src");
    const target = stopTarget.current;
    stopTarget.current = null;
    if (target) void fetch(target, { method: "DELETE", keepalive: true }).catch(() => undefined);
  }, []);

  const persist = useCallback((ended = false) => {
    const media = video.current;
    if (!media || episodeAdvanced.current || (!context && !webId)) return;
    const sourceDuration = sessionDelivery?.durationSeconds;
    const hasSourceDuration = typeof sourceDuration === "number" && Number.isFinite(sourceDuration) && sourceDuration > 0;
    const progressDuration = hasSourceDuration ? sourceDuration : media.duration;
    const position = pendingSeek.current ?? (media.error ? playbackPosition.current : media.currentTime);
    // My Content videos keep their own progress, apart from catalog history and Continue watching.
    if (!context) { if (webId && fileId && media.readyState >= 1) saveMyContentProgress(`web:${webId}:${fileId}`, position, progressDuration, ended); return; }
    if (Number.isFinite(progressDuration)) savePlaybackProgress({...context,resumeGeneration:resumeEpoch.current??currentResumeGeneration(playbackKey(context))}, sessionDelivery?.replacement?.href || playbackHref || window.location.pathname + window.location.search, position, progressDuration, ended, !compatibleDelivery || hasSourceDuration);
  }, [compatibleDelivery, context, fileId, playbackHref, sessionDelivery?.durationSeconds, sessionDelivery?.replacement?.href, webId]);

  const tryAnotherVersion = useCallback(() => {
    const current = sessionDeliveryRef.current;
    if (manualPlayback || versionSwitchPending.current || directReplacementRequest.current || !context || !canonicalItemId || assetId || !current?.sourceId?.startsWith("source_torbox_")) return;
    nextRequest.current?.abort();
    learnPlaybackProblem.current();
    pendingSeek.current = pendingSeek.current ?? (video.current?.error ? playbackPosition.current : video.current?.currentTime ?? playbackPosition.current);
    persist();
    versionSwitchPending.current = true; setSwitchingVersion(true);
    directCopyRecovery.current = new DirectCopyRecovery(); directCopyRecovery.current.reject(current.sourceId);
    directRefreshRequest.current?.abort(); directRefreshRequest.current = null;
    directRecovery.current = new DirectDeliveryRecovery();
    startupRecovery.current.fail(); video.current?.pause(); setPlaying(false);
    setWaiting(true); setSettingsOpen(false); setControlsVisible(true);
    setPlaybackNotice("Trying another version from your saved candidates…");
    void openSession("auto", null, false, false, false, true, true);
  }, [assetId, canonicalItemId, context, manualPlayback, openSession, persist]);

  const closePlayer = useCallback(() => {
    nextRequest.current?.abort();
    persist();
    releasePlayback();
    if (onClose) onClose();
    else if (standaloneCloseAction(backHref, document.referrer, window.location.origin) === "back") window.history.back();
    else window.location.replace(backHref);
  }, [backHref, persist, releasePlayback, onClose]);

  const revealControls = useCallback(() => {
    if(tvControls||lockedRef.current)return;
    setControlsVisible(true);
    if (controlsTimer.current) clearTimeout(controlsTimer.current);
    if (playing && scrubTime === null && !subtitlesOpen && !settingsOpen) controlsTimer.current = setTimeout(() => { if (document.documentElement.dataset.noviTv !== "true" || !player.current?.querySelector("[data-tv-focused]")) setControlsVisible(false); }, 2_800);
  }, [playing, scrubTime, settingsOpen, subtitlesOpen,tvControls]);

  useEffect(() => {
    if (controlsTimer.current) clearTimeout(controlsTimer.current);
    if(tvControls)return;
    if (playing && controlsVisible && scrubTime === null && !subtitlesOpen && !settingsOpen) controlsTimer.current = setTimeout(() => { if (document.documentElement.dataset.noviTv !== "true" || !player.current?.querySelector("[data-tv-focused]")) setControlsVisible(false); }, 2_800);
    return () => { if (controlsTimer.current) clearTimeout(controlsTimer.current); };
  }, [controlsVisible, playing, scrubTime, settingsOpen, subtitlesOpen,tvControls]);

  useEffect(() => {
    if (pending || tvControls) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const dialog = player.current?.closest("dialog");
      if (dialog && !dialog.open) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (settingsOpen || subtitlesOpen) {
          const label = settingsOpen ? "Playback settings" : "Choose subtitles";
          setSettingsOpen(false); setSubtitlesOpen(false);
          player.current?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)?.focus();
        } else closePlayer();
        return;
      }
      if (event.key === " " && event.target === document.body) { event.preventDefault(); togglePlayback(); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closePlayer, togglePlayback, pending, settingsOpen, subtitlesOpen, tvControls]);

  useEffect(() => {
    const onFullscreen = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => document.removeEventListener("fullscreenchange", onFullscreen);
  }, []);

  const seek = useCallback((value: number) => {
    const media = video.current;
    if (!media) return false;
    const accepted = seekPlayback(media, value, sessionDelivery?.durationSeconds);
    reportDiagnostic.current(accepted ? "seek-requested" : "seek-rejected", { requestedPosition: value });
    if (accepted) setCurrentTime(playbackTimeline(media, sessionDelivery?.durationSeconds).position);
    else { setControlsVisible(true); setPlaybackNotice("This stream cannot seek yet. Try again once more of it is prepared."); }
    return accepted;
  }, [sessionDelivery?.durationSeconds]);
  useEffect(() => { seekRef.current = seek; }, [seek]);

  const endScrub = useCallback(() => {
    if (!scrubber.active) return;
    scrubber.end();
    setScrubTime(null);
    setPreview(null);
  }, [scrubber]);
  // A drag can finish outside the slider; listen on the window while it lasts.
  const scrubbing = scrubTime !== null;
  useEffect(() => {
    if (!scrubbing) return;
    window.addEventListener("pointerup", endScrub); window.addEventListener("pointercancel", endScrub); window.addEventListener("blur", endScrub);
    return () => { window.removeEventListener("pointerup", endScrub); window.removeEventListener("pointercancel", endScrub); window.removeEventListener("blur", endScrub); };
  }, [scrubbing, endScrub]);
  useEffect(() => () => { scrubber.end(); }, [scrubber]);

  useEffect(() => {
    if (!context || !("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    session.metadata = new MediaMetadata({
      title: context.episodeName || context.name,
      artist: context.mediaType === "series" ? `${context.name} · ${seasonEpisode(context)}` : context.year || "Novi",
      album: "Novi",
      artwork: context.imageUrl ? [{ src: context.imageUrl }] : [],
    });
    const handlers: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
      play: () => { void startPlayback(); },
      pause: () => video.current?.pause(),
      seekbackward: (details) => seek((video.current?.currentTime || 0) - (details.seekOffset || 10)),
      seekforward: (details) => seek((video.current?.currentTime || 0) + (details.seekOffset || 10)),
      seekto: (details) => { if (typeof details.seekTime === "number") seek(details.seekTime); },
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
  }, [context, seek, startPlayback]);

  const subtitle = useEnglishSubtitles(context, { torrentId: activeTorrentId, fileId: activeFileId, assetId: activeAssetId, delivery: sessionDelivery?.delivery, pending });

  const captionMode = captionTrackMode(subtitleChoice === "english" && Boolean(subtitle.url), nativeVideoFullscreen);

  useEffect(() => {
    if (externalTrack.current) externalTrack.current.track.mode = captionMode;
  }, [captionMode, subtitle.url]);

  // Captions are drawn in Novi's own layer: native cue painting disappears in
  // desktop fullscreen once the player overlay fades out. Cues are sampled from
  // the video clock every frame because `cuechange`/`activeCues` update too
  // coarsely and skip short cues (see ./captions).
  useEffect(() => {
    const track = externalTrack.current?.track;
    if (!track || captionMode !== "hidden") { setCaptionText(""); return; }
    let frame = 0, shown = "";
    const update = () => {
      const media = video.current;
      const text = media ? cueTextAt(track.cues as ArrayLike<{ startTime: number; endTime: number; text?: string }> | null, media.currentTime) : "";
      if (text !== shown) { shown = text; setCaptionText(text); }
      frame = requestAnimationFrame(update);
    };
    update();
    return () => { cancelAnimationFrame(frame); setCaptionText(""); };
  }, [captionMode, subtitle.url]);

  // iOS plays fullscreen video outside the page, where only native cues can appear.
  useEffect(() => {
    const media = video.current;
    if (!media) return;
    const begin = () => setNativeVideoFullscreen(true), end = () => setNativeVideoFullscreen(false);
    media.addEventListener("webkitbeginfullscreen", begin);
    media.addEventListener("webkitendfullscreen", end);
    return () => { media.removeEventListener("webkitbeginfullscreen", begin); media.removeEventListener("webkitendfullscreen", end); };
  }, []);

  useEffect(() => {
    const save = () => persist();
    window.addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", save);
    return () => { save(); window.removeEventListener("pagehide", save); document.removeEventListener("visibilitychange", save); };
  }, [persist]);

  // Releasing is deliberately dependency-free: it must run once, when the player
  // is genuinely finished, not every time delivery switches source.
  useEffect(() => {
    window.addEventListener("pagehide", releasePlayback);
    return () => { releasePlayback(); window.removeEventListener("pagehide", releasePlayback); };
  }, [releasePlayback]);

  function loaded() {
    if (!video.current) return;
    if (startupRecovery.current.terminal) return;
    if (!needsPlayGesture.current) setPlaybackNotice("Starting playback…");
    setDuration(playbackTimeline(video.current, sessionDelivery?.durationSeconds).duration);
    if (externalTrack.current) externalTrack.current.track.mode = captionMode;
    if(pendingSeek.current!==null){seek(pendingSeek.current);pendingSeek.current=null;if(pendingPaused.current){video.current.pause();setWaiting(false);setPlaying(false);setPlaybackNotice(null);}return}
    if (!context) return;
    const saved = readPlaybackHistory().find((item) => item.key === playbackKey(context));
    const fullDuration = playbackTimeline(video.current, sessionDelivery?.durationSeconds).duration;
    if (!resumeFromStart && saved && resumable(saved) && (!fullDuration || saved.positionSeconds < fullDuration)) seek(saved.positionSeconds);
  }

  useEffect(() => {
    const media = video.current;
    if (!media || pending) return;
    return observePlaybackTimeline(media, () => {
      const timeline = playbackTimeline(media, sessionDelivery?.durationSeconds);
      if (media.readyState >= 1 && !media.error && pendingSeek.current === null) playbackPosition.current = timeline.position;
      setBufferedEnd(bufferedAhead(media, timeline.position));
      directRecovery.current.observe(timeline.position, !media.paused && !media.error && media.readyState >= 3 && pendingSeek.current === null, media.seeking);
      startupRecovery.current.observe(timeline.position, !media.paused && media.readyState >= 2, media.seeking);
      setCurrentTime(timeline.position);
      setDuration(timeline.duration);
      setMediaDuration(media.readyState >= 1 && Number.isFinite(media.duration) ? media.duration : 0);
      updateMediaSessionPosition(timeline.position, timeline.duration, media.playbackRate);
      if ((context || webId) && !media.paused && !media.seeking && media.readyState >= 1 && Date.now() - lastSaved.current >= 10_000) { lastSaved.current = Date.now(); persist(); }
    });
  }, [context, pending, persist, sessionDelivery?.durationSeconds, webId]);

  function chooseSubtitles(choice: "english" | "off") {
    setSubtitleChoice(choice);
    setSubtitlesOpen(false);
    if (externalTrack.current) externalTrack.current.track.mode = captionTrackMode(choice === "english" && Boolean(subtitle.url), nativeVideoFullscreen);
    revealControls();
  }

  const shownTime = scrubTime ?? currentTime;
  // Touch drags have no hover, so the time bubble follows the scrub position.
  const seekBubble = scrubTime !== null && duration > 0 ? { time: scrubTime, left: Math.min(100, scrubTime / duration * 100) } : preview;
  function beginScrub(event: React.PointerEvent<HTMLInputElement>) {
    const media = video.current;
    if (!media || duration <= 0 || media.readyState < 1 || (event.pointerType === "mouse" && event.button !== 0)) return;
    scrubber.begin(media, currentTime);
    setScrubTime(currentTime);
    revealControls();
  }
  function previewSeek(event: React.PointerEvent<HTMLInputElement>) { const bounds = event.currentTarget.getBoundingClientRect(); const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)); setPreview({ time: duration * fraction, left: fraction * 100 }); }
  function changeVolume(value: number) { if (video.current) { video.current.volume = value; video.current.muted = value === 0; setVolume(value); setMuted(value === 0); } }
  function toggleMute() { if (video.current) { video.current.muted = !video.current.muted; setMuted(video.current.muted); } }
  const toggleFullscreen = useCallback(async () => {
    if (document.fullscreenElement && typeof document.exitFullscreen === "function") { await document.exitFullscreen(); return; }
    if (typeof player.current?.requestFullscreen === "function") { await player.current.requestFullscreen(); return; }
    const media = video.current as WebKitFullscreenVideo | null;
    if (media?.webkitDisplayingFullscreen && media.webkitExitFullscreen) { media.webkitExitFullscreen(); return; }
    media?.webkitEnterFullscreen?.();
  }, []);

  const toggleControls = useCallback(() => {
    if (controlsTimer.current) clearTimeout(controlsTimer.current);
    setSettingsOpen(false); setSubtitlesOpen(false);
    setControlsVisible((visible) => !visible);
  }, []);
  const surfaceClicks = useMemo(() => createPlayerClickActions(togglePlayback, () => { void toggleFullscreen(); }, 300, toggleControls), [toggleFullscreen, togglePlayback, toggleControls]);
  useEffect(() => () => surfaceClicks.cancel(), [surfaceClicks]);
  const skipRef = useRef<(seconds: number) => void>(() => {});
  const showLockHint = useCallback(() => {
    setLockHint(true);
    if (lockHintTimer.current) clearTimeout(lockHintTimer.current);
    // Long enough to read the pill and reach it.
    lockHintTimer.current = setTimeout(() => setLockHint(false), 4_000);
  }, []);
  const tapToggleRef = useRef<() => void>(() => {});
  useEffect(() => { tapToggleRef.current = () => { if (lockedRef.current) showLockHint(); else toggleControls(); }; }, [showLockHint, toggleControls]);
  const [touchTaps] = useState(() => createTouchTapSeek({
    toggle: () => tapToggleRef.current(),
    skip: seconds => { if (!lockedRef.current) skipRef.current(seconds); },
    indicate: (side, seconds) => {
      if (lockedRef.current) return;
      setSeekIndicator(current => ({ side, seconds, key: (current?.key ?? 0) + 1 }));
      if (seekIndicatorTimer.current) clearTimeout(seekIndicatorTimer.current);
      seekIndicatorTimer.current = setTimeout(() => setSeekIndicator(null), 700);
    },
  }));
  useEffect(() => () => { touchTaps.cancel(); if (seekIndicatorTimer.current) clearTimeout(seekIndicatorTimer.current); if (lockHintTimer.current) clearTimeout(lockHintTimer.current); }, [touchTaps]);
  function surfaceClick(event: React.MouseEvent<HTMLElement>) {
    if (surfacePointerType.current !== "mouse" && surfacePointerType.current !== "") {
      const bounds = event.currentTarget.getBoundingClientRect();
      touchTaps.tap(event.clientX - bounds.left < bounds.width / 2 ? -1 : 1);
      return;
    }
    if (locked) { showLockHint(); return; }
    surfaceClicks.click(event.detail, surfacePointerType.current);
  }
  function skip(seconds: number) { const media = video.current; if (media) { seek(media.currentTime + seconds); revealControls(); } }
  useEffect(() => { skipRef.current = (seconds: number) => { const media = video.current; if (media) seek(media.currentTime + seconds); }; }, [seek]);

  // Speed and fit apply to the one mounted video, including after source switches.
  useEffect(() => { if (video.current) video.current.playbackRate = playbackRate; }, [playbackRate, sessionDelivery?.id]);
  // Cast appears only when a device is reported. WebKit's AirPlay events come first:
  useEffect(() => {
    const media = video.current as (HTMLVideoElement & { remote?: RemotePlaybackLike; webkitShowPlaybackTargetPicker?: () => void }) | null;
    if (!media || tvControls) return;
    let watchId: number | null = null, cancelled = false;
    const airplay = (event: Event) => setCastAvailable((event as Event & { availability?: string }).availability === "available");
    if (media.webkitShowPlaybackTargetPicker) media.addEventListener("webkitplaybacktargetavailabilitychanged", airplay);
    else if (media.remote?.watchAvailability) {
      media.remote.watchAvailability(available => { if (!cancelled) setCastAvailable(available); }).then(id => { watchId = id; if (cancelled) media.remote?.cancelWatchAvailability?.(id).catch(() => undefined); }).catch(() => { if (!cancelled) setCastAvailable(false); });
    }
    return () => {
      cancelled = true;
      media.removeEventListener("webkitplaybacktargetavailabilitychanged", airplay);
      if (watchId !== null) media.remote?.cancelWatchAvailability?.(watchId).catch(() => undefined);
    };
  }, [sessionDelivery?.id, tvControls]);
  function castPlayback() {
    const media = video.current as (HTMLVideoElement & { remote?: RemotePlaybackLike; webkitShowPlaybackTargetPicker?: () => void }) | null;
    if (!media) return;
    if (media.webkitShowPlaybackTargetPicker) media.webkitShowPlaybackTargetPicker();
    else void media.remote?.prompt?.().catch(() => undefined);
  }
  // Drag a sheet down by its handle or header to close it (phones; works with a mouse too).
  const sheetDrag = useRef<{ id: number; startY: number; lastY: number; lastTime: number; velocity: number; sheet: HTMLElement } | null>(null);
  function sheetDragHandlers(close: () => void) {
    return {
      onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
        if ((event.pointerType === "mouse" && event.button !== 0) || (event.target as HTMLElement).closest("button")) return;
        const sheet = event.currentTarget.parentElement;
        if (!sheet) return;
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Capture is an enhancement. */ }
        sheetDrag.current = { id: event.pointerId, startY: event.clientY, lastY: event.clientY, lastTime: event.timeStamp, velocity: 0, sheet };
        sheet.style.transition = "none";
      },
      onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
        const drag = sheetDrag.current;
        if (!drag || drag.id !== event.pointerId) return;
        const elapsed = Math.max(1, event.timeStamp - drag.lastTime);
        drag.velocity = (event.clientY - drag.lastY) / elapsed;
        drag.lastY = event.clientY; drag.lastTime = event.timeStamp;
        drag.sheet.style.transform = `translateY(${sheetDragOffset(event.clientY - drag.startY)}px)`;
      },
      onPointerUp(event: React.PointerEvent<HTMLDivElement>) {
        const drag = sheetDrag.current;
        if (!drag || drag.id !== event.pointerId) return;
        sheetDrag.current = null;
        drag.sheet.style.transition = "";
        if (sheetDragDismisses(event.clientY - drag.startY, drag.velocity, drag.sheet.offsetHeight)) {
          drag.sheet.style.transform = "translateY(100%)";
          setTimeout(close, 160);
        } else drag.sheet.style.transform = "";
      },
      onPointerCancel() {
        const drag = sheetDrag.current;
        sheetDrag.current = null;
        if (drag) { drag.sheet.style.transition = ""; drag.sheet.style.transform = ""; }
      },
    };
  }
  function lockScreen() {
    lockedRef.current = true;
    if (controlsTimer.current) clearTimeout(controlsTimer.current);
    setSettingsOpen(false); setSubtitlesOpen(false); setControlsVisible(false); setLocked(true); showLockHint();
  }
  // The ref must change before revealControls: it reads lockedRef, which the
  // state effect would only update after the next render (so unlocking used to
  // hide the pill but never bring the controls back).
  function unlockScreen() {
    lockedRef.current = false;
    if (lockHintTimer.current) clearTimeout(lockHintTimer.current);
    setLocked(false); setLockHint(false);
    revealControls();
  }
  function openSheet(sheet: "settings" | "audio" | "subtitles") {
    if (sheet === "settings") { setSettingsOpen(open => !open); setSettingsPanel("main"); setSubtitlesOpen(false); }
    else { const toggleOff = subtitlesOpen && mediaTab === sheet; setMediaTab(sheet); setSubtitlesOpen(!toggleOff); setSettingsOpen(false); }
    revealControls();
  }

  const tvMenus: TvPlayerMenu[] = [
    { id: "audio", label: "Audio", description: sessionDelivery?.delivery !== "torbox-direct" && sessionDelivery?.audioStreams.length ? "Choose an available audio track." : "This stream uses its default audio. Track selection is unavailable for this delivery method.", options: sessionDelivery?.delivery !== "torbox-direct" ? (sessionDelivery?.audioStreams || []).map(stream => ({ id: String(stream.index), label: `${stream.title || stream.language || `Track ${stream.index}`} · ${stream.codec}${stream.channels ? ` · ${stream.channels}ch` : ""}`, selected: sessionDelivery?.selectedAudioStreamIndex === stream.index, select: () => { void openSession(sessionDelivery!.quality,stream.index); } })) : [] },
    { id: "subtitles", label: "Captions", description: subtitle.status, options: [
      { id: "off", label: "Off", selected: subtitleChoice === "off", select: () => chooseSubtitles("off") },
      { id: "english", label: subtitle.label, selected: subtitleChoice === "english" && Boolean(subtitle.url), disabled: !subtitle.url, select: () => chooseSubtitles("english") },
      ...(subtitle.canTryAnother ? [{ id: "another", label: subtitle.trying ? "Finding another subtitle…" : "Try another subtitle", disabled: subtitle.trying, select: () => { setSubtitleChoice("english"); subtitle.tryAnother(); } }] : []),
    ] },
    { id: "quality", label: "Quality", description: sessionDelivery?.qualityOptions.length ? "Available choices depend on this stream and delivery method." : "Quality selection is unavailable for this stream.", options: (sessionDelivery?.qualityOptions || []).map(quality => ({ id: String(quality), label: qualityLabel(quality,sessionDelivery?.delivery === "torbox-direct"), selected: sessionDelivery?.quality === quality, select: () => { void openSession(quality,sessionDelivery?.selectedAudioStreamIndex ?? null); } })) },
    { id: "information", label: "Info", description: deliveryInformation(sessionDelivery, compatibleDelivery, activeAssetId, playingSize), options: noviDelivery && sessionDelivery?.delivery === "torbox-direct" ? [{id:"novi",label:"Try streaming through Novi",select:useNoviDelivery}] : [] },
  ];
  const primaryTitle = context?.name || title || "Novi playback";
  const secondaryTitle = context?.mediaType === "series" ? `${seasonEpisode(context)}${context.episodeName ? ` · ${context.episodeName}` : ""}` : context?.year || "Now playing";
  const versionButton = !manualPlayback && !pending && context && canonicalItemId && !assetId && torboxDirectStreamingEnabled && sessionDelivery?.sourceId?.startsWith("source_torbox_")
    ? <button className={styles.versionButton} type="button" disabled={!tvControls && switchingVersion} aria-disabled={switchingVersion || undefined} aria-busy={switchingVersion || undefined} onClick={tryAnotherVersion} title="Reject this copy and resume another at your current position">{switchingVersion ? "Switching version…" : "Try another version"}</button> : null;

  const introSession = sessionDelivery?.id;
  const deliveredIntro = sessionDelivery?.episodeMarkers?.intro;
  const introTimelineDuration = sessionDelivery?.compatible ? sessionDelivery.durationSeconds ?? 0 : mediaDuration;
  const lookupRuntime = Number.isFinite(introTimelineDuration) && (video.current?.readyState ?? 0) >= 1
    ? Math.round(introTimelineDuration * 10) * 100 : 0;
  const [communityIntro, setCommunityIntro] = useState<{ sessionId: string; runtime: number; marker: IntroMarker } | null>(null);
  const usableDeliveredIntro = introMatchesTimeline(deliveredIntro, introTimelineDuration);
  const lookupIntro = !usableDeliveredIntro && !pending && !switchingVersion && (context?.mediaType === "series" || /^item_series_tvdb_\d+_s\d+_e\d+$/.test(canonicalItemId ?? ""));
  useEffect(() => {
    if (!lookupIntro || !introSession || lookupRuntime < 10_000 || lookupRuntime > 21_600_000) return;
    const controller = new AbortController();
    void fetch(`/api/v1/playback/sessions/${encodeURIComponent(introSession)}/community-intro?durationMs=${lookupRuntime}`, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Intro lookup unavailable.");
      const result = await response.json() as { status: string; intro?: IntroMarker };
      if (controller.signal.aborted) return;
      reportDiagnostic.current("intro-provider", { markerLookup: result.status });
      if (result.status === "matched" && result.intro) setCommunityIntro({ sessionId: introSession, runtime: lookupRuntime, marker: result.intro });
    }).catch(() => {
      if (!controller.signal.aborted) reportDiagnostic.current("intro-provider", { markerLookup: "unavailable" });
    });
    return () => controller.abort();
  }, [introSession, lookupIntro, lookupRuntime]);
  const matchingCommunity = communityIntro?.sessionId === introSession && communityIntro?.runtime === lookupRuntime ? communityIntro.marker : undefined;
  const introMarker = usableDeliveredIntro ? deliveredIntro : matchingCommunity ?? deliveredIntro;

  function introAction(position: number) {
    const media = video.current;
    if (!introMarker) return sessionDelivery?.providerStreaming ? "provider-conversion" : "no-marker";
    if (!media || media.readyState < 1 || media.error || media.ended || media.seeking || pendingSeek.current !== null || pending || waiting || switchingVersion) return "player-not-ready";
    const decision = introSkipDecision(introMarker, position, sessionDelivery?.compatible ? introTimelineDuration : media.duration);
    if (typeof decision !== "number" || tvControls) return decision;
    if (nativeVideoFullscreen) return "native-fullscreen";
    if (settingsOpen || subtitlesOpen) return "menu-open";
    return decision;
  }
  const introDecision = introAction(currentTime);
  const introStatus = typeof introDecision === "number" ? "shown" : introDecision;
  const hasIntroMarker = Boolean(introMarker);
  useEffect(() => {
    if (!tvControls && !pending && sessionDelivery?.id && (context?.mediaType === "series" || /^item_series_tvdb_\d+_s\d+_e\d+$/.test(canonicalItemId ?? ""))) {
      reportDiagnostic.current("intro-button", { introStatus, hasIntroMarker });
    }
  }, [canonicalItemId, context?.mediaType, hasIntroMarker, introStatus, pending, sessionDelivery?.id, tvControls]);

  const skipIntroButton = typeof introDecision === "number" ? <button ref={bindIntroButton} className={styles.introAction} data-player-episode-action type="button" onClick={() => {
    const target = introAction(video.current?.currentTime ?? NaN);
    if (typeof target !== "number") return;
    player.current?.querySelector<HTMLElement>(tvControls ? '[data-player-primary]' : '[data-tv-surface]')?.focus({ preventScroll: true });
    seek(target);
  }}>Skip Intro</button> : null;

  const [successor, setSuccessor] = useState<{ key: string; next: EpisodeActionTarget | null; autoplay: boolean } | null>(null);
  const [nextBusy, setNextBusy] = useState(false);
  const [nextError, setNextError] = useState<string | null>(null);
  const episodeKey = context?.mediaType === "series" && context.seasonNumber != null && context.episodeNumber != null
    ? `${context.tvdbId}:${context.seasonNumber}:${context.episodeNumber}` : null;
  const playbackEnded = Boolean(video.current?.ended);
  const nextWindow = playbackEnded || inNextEpisodeWindow(currentTime, duration);
  const shouldFindNext = !pending && Boolean(episodeKey) && nextWindow;
  const successorKey = successor?.key;
  useEffect(() => {
    if (!shouldFindNext || !episodeKey || successorKey === episodeKey) return;
    const [series, season, episode] = episodeKey.split(":");
    const controller = new AbortController();
    const query = new URLSearchParams({ series, season, episode });
    void fetch(`/api/v1/playback/next-episode?${query}`, { signal: controller.signal }).then(async response => {
      if (!response.ok) return;
      const result = await response.json() as { next: EpisodeActionTarget | null; autoplay: boolean };
      if (!controller.signal.aborted) setSuccessor({ ...result, key: episodeKey });
    }).catch(() => undefined);
    return () => controller.abort();
  }, [episodeKey, shouldFindNext, successorKey]);
  useEffect(() => () => nextRequest.current?.abort(), [episodeKey, sessionDelivery?.id]);

  async function advanceEpisode() {
    if (!context || successor?.key !== episodeKey || !successor.next || nextRequest.current || pending) return;
    const controller = new AbortController();
    nextRequest.current = controller;
    const nextContext = contextFor(context, successor.next);
    setNextBusy(true);
    setNextError(null);
    try {
      const href = episodeWatchHref(await acquireWatch(context, successor.next, () => undefined, controller.signal, { resume: true, directOnly: true }), nextContext, { resume: true });
      const response = await fetch("/api/v1/playback/resolve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ href }), signal: controller.signal });
      if (!response.ok) throw new Error("Next episode unavailable.");
      const props = await response.json() as WatchPlaybackProps;
      if (controller.signal.aborted) return;
      persist(Boolean(video.current?.ended));
      episodeAdvanced.current = true;
      releasePlayback();
      if (onEpisodeAdvance) onEpisodeAdvance(href, props);
      else window.location.replace(href);
    } catch {
      if (!controller.signal.aborted) setNextError("Could not open the next episode. Try again.");
    } finally {
      if (nextRequest.current === controller) { nextRequest.current = null; setNextBusy(false); }
    }
  }
  const nextAvailable = Boolean(successor?.key === episodeKey && successor?.next && !pending && !switchingVersion && nextWindow);
  const nextVisible = nextAvailable && !nativeVideoFullscreen && !settingsOpen && !subtitlesOpen;
  const nextEpisodeButton = <NextEpisode key={sessionDelivery?.id ?? episodeKey} visible={nextVisible} autoplay={nextAvailable && Boolean(successor?.autoplay)} video={video} advance={() => { void advanceEpisode(); }} busy={nextBusy} error={nextError} />;

  return <main className={styles.page}>
    <section ref={player} onFocusCapture={revealControls} className={styles.player} onPointerMove={(event) => { if (event.pointerType === "mouse") revealControls(); }} onPointerDown={(event) => { surfacePointerType.current = event.pointerType; }} onMouseLeave={() => surfacePointerType.current === "mouse" && playing && !subtitlesOpen && setControlsVisible(false)}>
      {/* Subtitle availability is dynamic; the track is mounted and explicitly activated when discovery completes. */}
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <video ref={video} playsInline controls={nativeControls} preload="metadata" style={fit === "contain" ? undefined : { objectFit: fit }} onSeeked={() => { if (!scrubber.active) persist(); }} data-mobile-native-controls="enabled" onLoadedMetadata={loaded} onPlay={() => { if (pending || startupRecovery.current.terminal) return; needsPlayGesture.current = false; setPlaying(true); setControlsVisible(true); const buffering = (video.current?.readyState ?? 0) < 3; setWaiting(buffering); setPlaybackNotice(buffering ? "Buffering…" : null); if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing"; }} onPause={() => { if (scrubber.active) return; setPlaying(false); persist(); if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused"; }} onVolumeChange={() => { if (video.current) { setVolume(video.current.volume); setMuted(video.current.muted); } }} onWaiting={() => { if (!pending && !startupRecovery.current.terminal && !needsPlayGesture.current && !pendingPaused.current && !video.current?.paused) { setWaiting(true); setPlaybackNotice("Buffering…"); } }} onPlaying={() => { if (startupRecovery.current.terminal) return; setWaiting(false); setPlaybackNotice(null); }} onEnded={() => { setPlaying(false); persist(true); revealControls(); if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "none"; }}>
        {subtitle.url ? <track key={subtitle.url} ref={externalTrack} kind="subtitles" src={subtitle.url} srcLang="en" label="Novi English" default={subtitleChoice === "english"} /> : null}
      </video>
      {captionText ? <div className={`${styles.captions} ${controlsVisible || subtitlesOpen || settingsOpen || tvControls ? styles.captionsRaised : ""}`} aria-hidden="true"><span>{captionText}</span></div> : null}
      {!nativeControls && !tvControls ? <button className={styles.surfaceButton} data-tv-surface type="button" aria-label="Video controls" onClick={surfaceClick} onDoubleClick={() => surfaceClicks.doubleClick(surfacePointerType.current)} onKeyDown={(event) => { if (event.key === " ") { event.preventDefault(); togglePlayback(); } else if (event.key === "Enter") { event.preventDefault(); toggleControls(); } }} /> : null}
      {!tvControls && (pending || waiting) ? <div className={styles.loadingState} role="status"><div className={styles.spinner} aria-hidden="true" /><span>{pending ? pendingMessage || "Preparing the stream…" : playbackNotice || "Buffering…"}</span></div> : !tvControls && playbackNotice ? <div className={styles.playbackNotice} role="alert"><span>{playbackNotice}</span>{noviDelivery && offerNoviFallback ? <><button type="button" onClick={useNoviDelivery}>Try streaming through Novi</button><small>Novi can relay or convert this file for your device.</small></> : null}</div> : null}
      {nativeControls ? <button className={styles.mobileCloseButton} type="button" onClick={closePlayer} aria-label="Close playback and return to details"><PlayerIcon name="close" /></button> : null}
      {nativeControls && versionButton ? <div className={styles.mobileVersion}>{versionButton}</div> : null}
      {tvControls ? <TvPlayerControls title={primaryTitle} subtitle={secondaryTitle} playing={playing} pending={pending} waiting={waiting} ended={Boolean(video.current?.ended)} failed={startupRecovery.current.terminal} position={currentTime} duration={duration} notice={pending ? pendingMessage || "Preparing playback…" : playbackNotice} menus={tvMenus} toggle={togglePlayback} play={() => { if (!playing) togglePlayback(); }} pause={() => video.current?.pause()} seek={seek} close={closePlayer} episodeAction={nextEpisodeButton} extra={<>{nextVisible ? null : skipIntroButton}{versionButton}{noviDelivery && offerNoviFallback ? <button type="button" onClick={useNoviDelivery}>Try streaming through Novi</button> : null}</>} /> : null}
      {/* The browser action stays outside the auto-hiding transport controls. */}
      {!tvControls ? <div className={styles.episodeAction}>{nextEpisodeButton}{nextVisible ? null : skipIntroButton}</div> : null}
      {!nativeControls && !tvControls && seekIndicator ? <div key={seekIndicator.key} className={`${overlay.seekRipple} ${seekIndicator.side < 0 ? overlay.seekRippleBack : overlay.seekRippleForward}`} aria-hidden="true"><PlayerIcon name={seekIndicator.side < 0 ? "fastRewind" : "fastForward"} /><span>{seekIndicator.side < 0 ? "−" : "+"}{seekIndicator.seconds}s</span></div> : null}
      {!nativeControls && !tvControls && locked ? <div className={`${overlay.lockLayer} ${lockHint ? overlay.lockLayerVisible : ""}`}><button type="button" className={overlay.unlockButton} onClick={unlockScreen} aria-label="Unlock screen"><PlayerIcon name="lock" /><span>Screen locked · Tap to unlock</span></button></div> : null}
      {!nativeControls && !tvControls ? <div className={`${styles.chrome} ${overlay.chrome} ${!locked && (controlsVisible || subtitlesOpen || settingsOpen) ? styles.chromeVisible : ""}`}>
        <div className={overlay.topBar}>
          <button className={overlay.backButton} type="button" onClick={closePlayer} aria-label="Close playback and return to details" title="Back to details"><PlayerIcon name="back" /></button>
          <span className={overlay.topDivider} aria-hidden="true" />
          <div className={overlay.titleBlock}><strong>{primaryTitle}</strong><span>{secondaryTitle}</span></div>
          <div className={overlay.topActions}>

            {castAvailable ? <button className={overlay.iconButton} type="button" onClick={castPlayback} aria-label="Cast to a device" title="Cast"><PlayerIcon name="cast" /></button> : null}
          </div>
        </div>
        <div className={overlay.center}>
          <button className={overlay.centerSkip} type="button" onClick={() => skip(-15)} aria-label="Rewind 15 seconds" title="Rewind 15 seconds"><PlayerIcon name="rewind" /></button>
          <button className={overlay.centerPlay} type="button" onClick={togglePlayback} aria-label={playing ? "Pause" : "Play"}><PlayerIcon name={playing ? "pause" : "play"} /></button>
          <button className={overlay.centerSkip} type="button" onClick={() => skip(15)} aria-label="Forward 15 seconds" title="Forward 15 seconds"><PlayerIcon name="forward" /></button>
        </div>
        <div className={overlay.bottomBar}>
          <div className={overlay.progressRow}>
            <span className={overlay.time}>{formatTime(shownTime)}</span>
            <div className={overlay.seekShell}>
              {seekBubble ? <output className={overlay.seekBubble} style={{ left: `${seekBubble.left}%` }}>{formatTime(seekBubble.time)}</output> : null}
              <span className={overlay.buffered} aria-hidden="true" style={{ width: `${duration ? Math.min(100, Math.max(bufferedEnd, shownTime) / duration * 100) : 0}%` }} />
              <input className={overlay.seek} type="range" min="0" max={duration || 1} disabled={duration <= 0} step="0.1" value={Math.min(shownTime, duration)} onPointerDown={beginScrub} onChange={(event) => { const value = Number(event.target.value); if (scrubber.active) { scrubber.move(value); setScrubTime(value); revealControls(); } else seek(value); }} onPointerMove={previewSeek} onPointerLeave={() => setPreview(null)} aria-label="Playback position" aria-valuetext={`${formatTime(shownTime)} of ${formatTime(duration)}`} style={{ "--progress": `${duration ? Math.min(shownTime / duration * 100, 100) : 0}%` } as React.CSSProperties} />
            </div>
            <span className={overlay.time}>{duration > 0 ? `−${formatTime(Math.max(0, duration - shownTime))}` : "0:00"}</span>
          </div>
          <div className={overlay.toolbar}>
            <div className={overlay.volumeGroup}>
              <button type="button" className={overlay.toolButton} onClick={toggleMute} aria-label={muted ? "Unmute" : "Mute"} title={muted ? "Unmute" : "Mute"}><PlayerIcon name={muted || volume === 0 ? "muted" : "volume"} /><span className={overlay.toolLabel}>Audio</span></button>
              <input className={overlay.volume} type="range" min="0" max="1" step="0.05" value={muted ? 0 : volume} onChange={(event) => changeVolume(Number(event.target.value))} aria-label="Volume" style={{ "--progress": `${(muted ? 0 : volume) * 100}%` } as React.CSSProperties} />
            </div>
            <span className={overlay.toolDivider} aria-hidden="true" />
            <button className={`${overlay.toolButton} ${subtitleChoice === "english" && subtitle.url ? overlay.toolActive : ""}`} type="button" onClick={() => openSheet("subtitles")} aria-label="Choose subtitles" aria-haspopup="dialog" aria-expanded={subtitlesOpen} title="Audio and subtitles"><PlayerIcon name="captions" /><span className={overlay.toolLabel}>Subtitles</span></button>
            <span className={overlay.toolDivider} aria-hidden="true" />
            <button className={overlay.toolButton} type="button" onClick={() => openSheet("settings")} aria-label="Playback settings" aria-haspopup="dialog" aria-expanded={settingsOpen} title="Playback settings"><PlayerIcon name="settings" /><span className={overlay.toolLabel}>Settings</span></button>
            {versionButton ? <><span className={overlay.toolDivider} aria-hidden="true" /><button className={overlay.toolButton} type="button" disabled={switchingVersion} aria-busy={switchingVersion || undefined} onClick={tryAnotherVersion} aria-label={switchingVersion ? "Switching version" : "Try another version"} title="Reject this copy and resume another at your current position"><PlayerIcon name="versions" /><span className={overlay.toolLabel}>{switchingVersion ? "Switching…" : "Try New Version"}</span></button></> : null}
            <span className={overlay.toolDivider} aria-hidden="true" />
            <button className={overlay.toolButton} type="button" onClick={() => void toggleFullscreen()} aria-label={fullscreen ? "Exit full screen" : "Enter full screen"} title={fullscreen ? "Exit full screen" : "Full screen"}><PlayerIcon name={fullscreen ? "collapse" : "expand"} /><span className={overlay.toolLabel}>Fullscreen</span></button>
          </div>
        </div>
        {subtitlesOpen ? <div className={overlay.sheet} role="dialog" aria-label="Audio and subtitles">
          <div className={overlay.dragZone} {...sheetDragHandlers(() => setSubtitlesOpen(false))}><span className={overlay.grabber} aria-hidden="true" />
          <div className={overlay.tabs} role="tablist">{(["audio", "subtitles"] as const).map(tab => <button key={tab} type="button" role="tab" aria-selected={mediaTab === tab} onClick={() => setMediaTab(tab)}>{tab === "audio" ? "Audio" : "Subtitles"}</button>)}<button type="button" className={overlay.sheetClose} onClick={() => setSubtitlesOpen(false)} aria-label="Close audio and subtitles"><PlayerIcon name="close" /></button></div></div>
          {mediaTab === "audio" ? sessionDelivery?.delivery !== "torbox-direct" && sessionDelivery?.audioStreams.length ? <div className={overlay.options}>{sessionDelivery.audioStreams.map((stream) => <button key={stream.index} type="button" role="menuitemradio" aria-checked={sessionDelivery.selectedAudioStreamIndex === stream.index} onClick={() => void openSession(sessionDelivery.quality, stream.index)}><span className={overlay.radio} aria-hidden="true" /><span>{stream.title || stream.language || `Track ${stream.index}`}<small>{stream.codec}{stream.channels ? ` · ${stream.channels}ch` : ""}</small></span></button>)}</div>
            : <div className={overlay.notice}><PlayerIcon name="info" /><p>This stream plays its default audio track. Choosing a track is available when Novi relays or converts the file.</p></div>
            : <div className={overlay.options}>
              <button type="button" role="menuitemradio" aria-checked={subtitleChoice === "off"} onClick={() => chooseSubtitles("off")}><span className={overlay.radio} aria-hidden="true" /><span>Off</span></button>
              <button type="button" role="menuitemradio" aria-checked={subtitleChoice === "english" && Boolean(subtitle.url)} disabled={!subtitle.url} onClick={() => chooseSubtitles("english")}><span className={overlay.radio} aria-hidden="true" /><span>{subtitle.label}</span></button>
              {subtitle.canTryAnother ? <button type="button" className={overlay.outlineAction} disabled={subtitle.trying} onClick={() => { setSubtitleChoice("english"); subtitle.tryAnother(); }} title="Use a different English subtitle if these are out of sync"><PlayerIcon name="plus" /><span>{subtitle.trying ? "Finding another subtitle…" : "Try another subtitle"}</span></button> : null}
              {subtitle.status ? <p className={overlay.sheetNote}>{subtitle.status}</p> : null}
            </div>}
        </div> : null}
        {settingsOpen ? <div className={overlay.sheet} role="dialog" aria-label="Playback settings">
          <div className={overlay.dragZone} {...sheetDragHandlers(() => setSettingsOpen(false))}><span className={overlay.grabber} aria-hidden="true" />
          <div className={overlay.sheetHeader}>{settingsPanel !== "main" ? <button type="button" className={overlay.sheetBack} onClick={() => setSettingsPanel("main")} aria-label="Back to playback settings"><PlayerIcon name="back" /></button> : null}<strong>{settingsPanel === "speed" ? "Playback Speed" : settingsPanel === "fit" ? "Aspect Ratio" : settingsPanel === "quality" ? "Video Quality" : settingsPanel === "information" ? "Playback Information" : "Playback Settings"}</strong><button type="button" className={overlay.sheetClose} onClick={() => setSettingsOpen(false)} aria-label="Close playback settings"><PlayerIcon name="close" /></button></div></div>
          {settingsPanel === "main" ? <div className={overlay.rows}>
            <button type="button" onClick={() => setSettingsPanel("speed")}><PlayerIcon name="speed" /><span>Playback Speed</span><em>{rateLabel(playbackRate)}</em><PlayerIcon name="chevron" /></button>
            <button type="button" onClick={() => setSettingsPanel("fit")}><PlayerIcon name="fit" /><span>Aspect Ratio</span><em>{FITS.find(option => option.id === fit)?.label}</em><PlayerIcon name="chevron" /></button>
            <button type="button" onClick={() => setSettingsPanel("quality")}><PlayerIcon name="quality" /><span>Video Quality</span><em>{shortQualityLabel(sessionDelivery?.quality ?? "auto")}</em><PlayerIcon name="chevron" /></button>
            <span className={overlay.groupDivider} aria-hidden="true" />
            <button type="button" role="switch" aria-checked={locked} onClick={lockScreen}><PlayerIcon name="lock" /><span>Lock Player<small>Prevent accidental taps</small></span><i className={overlay.switch} aria-hidden="true" /></button>
            <button type="button" onClick={() => setSettingsPanel("information")}><PlayerIcon name="info" /><span>Playback Information</span><em /><PlayerIcon name="chevron" /></button>
          </div> : settingsPanel === "speed" ? <div className={overlay.options}>{SPEEDS.map(rate => <button key={rate} type="button" role="menuitemradio" aria-checked={playbackRate === rate} onClick={() => { setPlaybackRate(rate); setSettingsPanel("main"); }}><span className={overlay.radio} aria-hidden="true" /><span>{rateLabel(rate)}{rate === 1 ? <small>Normal</small> : null}</span></button>)}</div>
          : settingsPanel === "fit" ? <div className={overlay.options}>{FITS.map(option => <button key={option.id} type="button" role="menuitemradio" aria-checked={fit === option.id} onClick={() => { setFit(option.id); setSettingsPanel("main"); }}><span className={overlay.radio} aria-hidden="true" /><span>{option.label}<small>{option.detail}</small></span></button>)}</div>
          : settingsPanel === "quality" ? <div className={overlay.options}>{(sessionDelivery?.qualityOptions??["auto","original"]).map((quality)=><button key={quality} type="button" aria-pressed={sessionDelivery?.quality===quality} onClick={()=>void openSession(quality,sessionDelivery?.selectedAudioStreamIndex??null)}>{qualityLabel(quality, sessionDelivery?.delivery === "torbox-direct")} {sessionDelivery?.quality===quality?<b>✓</b>:null}</button>)}</div>
          : <div className={overlay.info}><dl><div><dt>Delivery</dt><dd>{sessionDelivery?.delivery === "torbox-direct" ? "Direct from TorBox" : compatibleDelivery ? "Through Novi · Compatible HLS" : "Through Novi · Original file"}</dd></div><div><dt>Source</dt><dd>{activeAssetId ? "Local library" : "TorBox provider"}</dd></div><div><dt>Resolution</dt><dd>{video.current?.videoWidth && video.current?.videoHeight ? `${video.current.videoWidth}×${video.current.videoHeight}` : "Preparing"}</dd></div><div><dt>Session</dt><dd>{sessionDelivery?.id ? sessionDelivery.method : "Compatibility route"}</dd></div></dl></div>}
        </div> : null}
      </div> : null}
    </section>
  </main>;
}

type RemotePlaybackLike = { prompt?: () => Promise<void>; watchAvailability?: (callback: (available: boolean) => void) => Promise<number>; cancelWatchAvailability?: (id?: number) => Promise<void> };
/** End of the buffered range that contains the playhead, on the displayed timeline. */
function bufferedAhead(media: HTMLMediaElement, position: number) {
  try {
    const ranges = media.buffered;
    for (let index = 0; index < ranges.length; index++) {
      if (ranges.start(index) <= media.currentTime + 0.5 && ranges.end(index) >= media.currentTime) return position + Math.max(0, ranges.end(index) - media.currentTime);
    }
  } catch { /* Buffer ranges are a visual hint only. */ }
  return position;
}
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
const FITS = [{ id: "contain", label: "Original", detail: "Show the whole picture" }, { id: "cover", label: "Zoom", detail: "Fill the screen, cropping edges" }, { id: "fill", label: "Stretch", detail: "Fill the screen, distorting shape" }] as const;
function rateLabel(rate: number) { return `${Number.isInteger(rate) ? rate.toFixed(1) : rate}×`; }
function shortQualityLabel(value: QualityChoice) { return value === "auto" ? "Auto" : value === "original" ? "Original" : `${value}p`; }
function updateMediaSessionPosition(position: number, duration: number, playbackRate: number) {
  if (!("mediaSession" in navigator) || typeof navigator.mediaSession.setPositionState !== "function" || !Number.isFinite(duration) || duration <= 0) return;
  try { navigator.mediaSession.setPositionState({ duration, playbackRate, position: Math.min(Math.max(position, 0), duration) }); } catch { /* Position state is an enhancement, not a playback requirement. */ }
}
function formatTime(value: number) { if (!Number.isFinite(value) || value < 0) return "0:00"; const total = Math.floor(value); const hours = Math.floor(total / 3600); const minutes = Math.floor(total % 3600 / 60); const seconds = String(total % 60).padStart(2, "0"); return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`; }
function seasonEpisode(context: PlaybackContext) { return Number.isInteger(context.seasonNumber) && Number.isInteger(context.episodeNumber) ? `S${context.seasonNumber} E${context.episodeNumber}` : "Episode"; }
/** The TV player's "Info" panel: how this stream is delivered and at what size. */
function deliveryInformation(sessionDelivery: SessionDelivery | null, compatibleDelivery: boolean, activeAssetId: string | null | undefined, playingSize: { width: number; height: number } | null) {
  const route = sessionDelivery?.delivery === "torbox-direct" ? sessionDelivery.providerStreaming ? "From TorBox · Converted stream" : "Direct from TorBox" : compatibleDelivery ? "Through Novi · Compatible HLS" : "Through Novi · Original file";
  const origin = activeAssetId ? "Local library" : "TorBox provider";
  const sourceVideo = sessionDelivery?.sourceVideo;
  const file = sourceVideo ? ` · File ${sourceVideo.label}${sourceVideo.width && sourceVideo.height ? ` (${sourceVideo.width}×${sourceVideo.height})` : sourceVideo.basis === "name" ? " (from file name)" : ""}` : "";
  const playing = playingSize ? ` · Playing ${resolutionLabel(playingSize.height, playingSize.width)} (${playingSize.width}×${playingSize.height})` : "";
  return `${route} · ${origin}${file}${playing}`;
}
function qualityLabel(value:QualityChoice,direct=false){return value==="auto"?(direct?"Auto · original file":"Auto · match connection"):value==="original"?"Original quality":`${value}p`}
type PlayerIconName = "play" | "pause" | "volume" | "muted" | "expand" | "collapse" | "close" | "rewind" | "forward" | "settings"
  | "back" | "versions" | "cast" | "captions" | "lock" | "speed" | "fit" | "quality" | "info" | "chevron" | "fastRewind" | "fastForward" | "plus";
const OUTLINE = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" } as const;
function PlayerIcon({ name }: { name: PlayerIconName }) {
  if (name === "back") return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5 8 12l7 7" {...OUTLINE} strokeWidth={2.2} /></svg>;
  if (name === "plus") return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" {...OUTLINE} strokeWidth={2} /></svg>;
  if (name === "chevron") return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" {...OUTLINE} /></svg>;
  if (name === "versions") return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5.5" r="2.6" {...OUTLINE} /><circle cx="6" cy="12" r="2.6" {...OUTLINE} /><circle cx="18" cy="18.5" r="2.6" {...OUTLINE} /><path d="m8.3 10.8 7.4-4.1M8.3 13.2l7.4 4.1" {...OUTLINE} /></svg>;
  if (name === "cast") return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9V7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-5M3 13a6 6 0 0 1 6 6M3 16.5A2.5 2.5 0 0 1 5.5 19" {...OUTLINE} /><circle cx="3.5" cy="19" r="1" fill="currentColor" /></svg>;
  if (name === "captions") return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3" {...OUTLINE} /><path d="M10.5 10.2a2.3 2.3 0 1 0 0 3.6M17 10.2a2.3 2.3 0 1 0 0 3.6" {...OUTLINE} /></svg>;
  if (name === "lock") return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2" {...OUTLINE} /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" {...OUTLINE} /><circle cx="12" cy="15.5" r="1.3" fill="currentColor" /></svg>;
  if (name === "speed") return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.2 17.5A9 9 0 1 1 19.8 17.5" {...OUTLINE} /><path d="m12 14 3.6-4.2" {...OUTLINE} strokeWidth={2} /><circle cx="12" cy="14" r="1.6" fill="currentColor" /></svg>;
  if (name === "fit") return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5.5" width="18" height="13" rx="2.5" {...OUTLINE} /><path d="M16.5 14.5h1" {...OUTLINE} strokeWidth={2.2} /></svg>;
  if (name === "quality") return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="5.5" width="19" height="13" rx="2.5" {...OUTLINE} /><text x="12" y="15.4" textAnchor="middle" fontSize="7.6" fontWeight="800" fill="currentColor" stroke="none" fontFamily="Arial, sans-serif">HD</text></svg>;
  if (name === "info") return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" {...OUTLINE} /><path d="M12 11v5" {...OUTLINE} /><circle cx="12" cy="8" r="1.1" fill="currentColor" /></svg>;
  if (name === "fastRewind" || name === "fastForward") return <svg viewBox="0 0 24 24" aria-hidden="true"><g transform={name === "fastForward" ? "translate(24 0) scale(-1 1)" : undefined}><path d="M11 6v12L3 12zM21 6v12l-8-6z" fill="currentColor" /></g></svg>;
  if (name === "close") return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>;
  if (name === "rewind" || name === "forward") return <svg viewBox="0 0 32 32" aria-hidden="true"><g transform={name === "forward" ? "translate(32 0) scale(-1 1)" : undefined}><path d="M7 9a11.5 11.5 0 1 1-2 12M7 3v6h6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></g><text x="17" y="21" textAnchor="middle" fontSize="11" fontWeight="700" fill="currentColor">15</text></svg>;
  if (name === "play") return <svg viewBox="0 0 32 32" aria-hidden="true"><path d="m10 6 16 10-16 10z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>;
  if (name === "pause") return <svg viewBox="0 0 32 32" aria-hidden="true"><rect x="7" y="5" width="7" height="22" rx="2" /><rect x="19" y="5" width="7" height="22" rx="2" /></svg>;
  if (name === "settings") return <SettingsIcon />;
  if (name === "volume" || name === "muted") return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z" />{name === "volume" ? <><path d="M16 8c1.2 1 1.8 2.3 1.8 4S17.2 15 16 16" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M18.5 5.5c2 1.7 3 3.8 3 6.5s-1 4.8-3 6.5" fill="none" stroke="currentColor" strokeWidth="2" /></> : <path d="m16 9 5 6m0-6-5 6" fill="none" stroke="currentColor" strokeWidth="2" />} </svg>;
  const inward = name === "collapse";
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={inward ? "M9 3v6H3m12-6v6h6M9 21v-6H3m12 6v-6h6" : "M9 3H3v6m12-6h6v6M9 21H3v-6m12 6h6v-6"} fill="none" stroke="currentColor" strokeWidth="2" /></svg>;
}
