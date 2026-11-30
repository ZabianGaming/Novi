import { heavyFrameDrops, type FrameSample } from "./codec-experience.ts";
import { SourceSuccessTracker } from "./source-success.ts";

export function mediaDiagnosticSnapshot(media: HTMLVideoElement) {
  const buffered: number[][] = [];
  try { for (let index = Math.max(0, media.buffered.length - 3); index < media.buffered.length; index++) buffered.push([media.buffered.start(index), media.buffered.end(index)]); } catch { /* Buffer ranges can change while reading. */ }
  let decodedFrames: number | undefined;
  let droppedFrames: number | undefined;
  try {
    const quality = media.getVideoPlaybackQuality?.();
    decodedFrames = quality?.totalVideoFrames ?? (media as HTMLVideoElement & { webkitDecodedFrameCount?: number }).webkitDecodedFrameCount;
    droppedFrames = quality?.droppedVideoFrames ?? (media as HTMLVideoElement & { webkitDroppedFrameCount?: number }).webkitDroppedFrameCount;
  } catch { /* Optional browser API. */ }
  // Intrinsic dimensions alone cannot distinguish decoding from a collapsed surface.
  let renderedWidth: number | undefined, renderedHeight: number | undefined;
  try { const bounds = media.getBoundingClientRect(); renderedWidth = bounds.width; renderedHeight = bounds.height; } catch { /* Detached/legacy media objects may not expose geometry. */ }
  const owner = media.ownerDocument;
  return { renderedWidth, renderedHeight, viewportWidth: owner?.defaultView?.innerWidth, viewportHeight: owner?.defaultView?.innerHeight,
    fullscreen: Boolean(owner?.fullscreenElement || (media as HTMLVideoElement & { webkitDisplayingFullscreen?: boolean }).webkitDisplayingFullscreen),
    position: media.currentTime, duration: Number.isFinite(media.duration) ? media.duration : null, readyState: media.readyState, networkState: media.networkState,
    paused: media.paused, ended: media.ended, seeking: media.seeking, errorCode: media.error?.code ?? null,
    videoWidth: media.videoWidth, videoHeight: media.videoHeight, decodedFrames, droppedFrames, buffered,
    delivery: media.currentSrc.startsWith("blob:") ? "mse" : /\.m3u8(?:\?|$)/i.test(media.currentSrc) ? "native-hls" : "file" };
}

/** Batch sparse events and sample stalls; never send timeupdate events or source URLs. */
export function installPlaybackDiagnostics(media: HTMLVideoElement, sessionId: string, send: typeof fetch = fetch, onHeavyFrameDrops?: () => void) {
  const started = performance.now(); let count = 0; let queue: Record<string, unknown>[] = []; let disposed = false;
  let previousPosition = media.currentTime, frameSamples = 0;
  let frameBaseline: FrameSample | null = null;
  let reportedFrameDrops = false;
  const reportedIntroStatuses = new Set<string>();
  const success = new SourceSuccessTracker();
  const visible = () => typeof document === "undefined" || document.visibilityState === "visible";
  const hasHeavyFrameDrops = () => !disposed && visible() && !media.paused && !media.ended && !media.seeking && media.readyState >= 3 && heavyFrameDrops(frameBaseline, mediaDiagnosticSnapshot(media));
  const resetFrames = () => { frameBaseline = null; success.reset(); };
  const sampleFrames = () => {
    if (!visible() || media.paused || media.ended || media.seeking || media.readyState < 3) { resetFrames(); return; }
    // Begin after playback advances beyond startup/seek, not at keyframe decode.
    if (!frameBaseline) frameBaseline = mediaDiagnosticSnapshot(media);
  };
  const frameResetEvents = ["seeking", "seeked", "waiting", "stalled", "pause", "emptied", "loadstart", "error", "abort", "ended"];
  for (const event of frameResetEvents) media.addEventListener(event, resetFrames);
  media.addEventListener("timeupdate", sampleFrames);
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", resetFrames);
  const flush = (leaving = false) => {
    if (!queue.length) return;
    const events = queue; queue = [];
    void send(`/api/v1/playback/sessions/${encodeURIComponent(sessionId)}/diagnostics`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ events }), ...(leaving && typeof Request !== "undefined" && "keepalive" in Request.prototype ? { keepalive: true } : {}) }).catch(() => undefined);
  };
  const record = (event: string, extra: Record<string, unknown> = {}) => {
    if (disposed || count >= 180) return;
    const introStatus = event === "intro-button" ? extra.introStatus : event === "intro-provider" ? extra.markerLookup : null;
    if (typeof introStatus === "string") {
      const key = `${event}:${introStatus}`;
      if (reportedIntroStatuses.has(key)) return;
      reportedIntroStatuses.add(key);
    }
    count++; queue.push({ ...extra, ...mediaDiagnosticSnapshot(media), event, elapsedMs: Math.round(performance.now() - started), visibility: typeof document === "undefined" ? "unknown" : document.visibilityState });
    if (queue.length >= 8 || event === "error" || event === "play-blocked" || event === "hls-error") flush();
  };
  const events = ["loadstart", "loadedmetadata", "loadeddata", "canplay", "canplaythrough", "playing", "waiting", "stalled", "suspend", "seeking", "seeked", "pause", "error", "ended", "abort", "emptied"];
  const listeners = events.map((event) => { const listener = () => record(event); media.addEventListener(event, listener); return { event, listener }; });
  let firstFrame: number | undefined = media.requestVideoFrameCallback?.(() => {
    firstFrame = undefined;
    record("first-frame");
  });
  const timer = setInterval(flush, 5_000);
  const stalled = setInterval(() => {
    if (!reportedFrameDrops && hasHeavyFrameDrops()) {
      reportedFrameDrops = true;
      try { onHeavyFrameDrops?.(); } catch { /* Optional learning must not interrupt playback. */ }
    }
    const evidence = success.observe(mediaDiagnosticSnapshot(media), performance.now(), visible());
    if (evidence) record("source-success", evidence);
    if (!media.paused && !media.ended && Math.abs(media.currentTime - previousPosition) < .1) record("no-progress");
    else if (!media.paused && media.readyState < 3) record("no-progress");
    else if (!media.paused && !media.ended && frameSamples++ % 12 === 0) record("frame-sample");
    previousPosition = media.currentTime;
  }, 10_000);
  record("attached");
  return {
    record, hasHeavyFrameDrops,
    dispose() {
      if (disposed) return;
      flush(true);
      disposed = true;
      if (firstFrame !== undefined) media.cancelVideoFrameCallback?.(firstFrame);
      clearInterval(timer);
      clearInterval(stalled);
      for (const { event, listener } of listeners) media.removeEventListener(event, listener);
      for (const event of frameResetEvents) media.removeEventListener(event, resetFrames);
      media.removeEventListener("timeupdate", sampleFrames);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", resetFrames);
    },
  };
}
