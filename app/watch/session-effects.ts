import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { PlaybackContext } from "../playback-history";

type RenewableDelivery = { id: string | null; url: string; delivery?: "torbox-direct" | "novi"; refreshAfterSeconds?: number };
export type SubtitleState = { url: string | null; status: string; label: string };
/** `tryAnother` swaps in the next-best provider subtitle; `trying` is true while it loads. */
export type EnglishSubtitles = SubtitleState & { tryAnother: () => void; canTryAnother: boolean; trying: boolean };

/** Report position and pause state for a server playback session, including on page exit. */
export function useSessionHeartbeat(video: RefObject<HTMLVideoElement | null>, sessionId: string | null | undefined, prepareNext = false) {
  useEffect(() => {
    if (!sessionId) return; let sequence = 0;
    const heartbeat = (event?: Event) => { const media = video.current; if (!media || media.readyState < 1 || media.error) return; sequence += 1; void fetch(`/api/v1/playback/sessions/${sessionId}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ sequence, positionSeconds: media.currentTime || 0, paused: media.paused }), ...((event?.type === "pagehide" || event?.type === "visibilitychange") && typeof Request !== "undefined" && "keepalive" in Request.prototype ? { keepalive: true } : {}) }).catch(() => undefined); };
    const timer = setInterval(heartbeat, 10_000);
    const media = video.current;
    let started = false;
    const notifyStart = () => {
      if (!prepareNext || started) return;
      started = true;
      void fetch(`/api/v1/playback/sessions/${encodeURIComponent(sessionId)}/start`, { method: "POST" }).catch(() => undefined);
    };
    media?.addEventListener("playing", notifyStart);
    const events = ["playing", "pause", "seeked", "ended"];
    for (const event of events) media?.addEventListener(event, heartbeat);
    window.addEventListener("pagehide", heartbeat);
    const hidden = (event: Event) => { if (document.visibilityState === "hidden") heartbeat(event); };
    document.addEventListener("visibilitychange", hidden);
    return () => { clearInterval(timer); media?.removeEventListener("playing", notifyStart); for (const event of events) media?.removeEventListener(event, heartbeat); window.removeEventListener("pagehide", heartbeat); document.removeEventListener("visibilitychange", hidden); };
  }, [video, sessionId, prepareNext]);
}

/** Refresh an expiring TorBox direct link, or renew the Novi session token before it lapses. */
export function useDeliveryRenewal<T extends RenewableDelivery>(
  sessionDelivery: T | null,
  nextDirectRefresh: RefObject<{ sessionId: string; seconds: number } | null>,
  renewalRevision: number,
  renewalRetry: boolean,
  refreshDirect: (required: boolean) => unknown,
  setSessionDelivery: Dispatch<SetStateAction<T | null>>,
) {
  useEffect(() => {
    const id = sessionDelivery?.id; if (!id) return;
    const controller = new AbortController();
    const direct = sessionDelivery.delivery === "torbox-direct";
    if (direct) {
      const renewal = setTimeout(() => { void refreshDirect(false); }, (renewalRetry ? 60 : nextDirectRefresh.current?.sessionId === id ? nextDirectRefresh.current.seconds : sessionDelivery.refreshAfterSeconds || 7200) * 1000);
      return () => { controller.abort(); clearTimeout(renewal); };
    }
    const renewal = setInterval(() => {
      void renewSessionToken(id, controller.signal).then(token => setSessionDelivery(current => current?.id === id ? { ...current, url: replaceToken(current.url, token) } : current)).catch(() => undefined);
    }, 3 * 60 * 60_000);
    return () => { controller.abort(); clearInterval(renewal); };
    // renewalRevision deliberately restarts the timer after a refresh.
  }, [sessionDelivery?.id, sessionDelivery?.delivery, sessionDelivery?.refreshAfterSeconds, renewalRevision, renewalRetry, refreshDirect, nextDirectRefresh, setSessionDelivery]);
}

type SubtitleSource = { torrentId: string | null | undefined; fileId: string | null | undefined; assetId: string | null | undefined; delivery: string | undefined; pending: boolean };

function subtitleParameters(context: PlaybackContext, source: SubtitleSource) {
  const parameters = new URLSearchParams({ tvdbId: String(context.tvdbId), mediaType: context.mediaType, title: context.name });
  if (source.torrentId) parameters.set("torrentId", source.torrentId);
  if (source.fileId) parameters.set("fileId", source.fileId);
  if (source.assetId) parameters.set("assetId", source.assetId);
  if (!source.assetId && source.delivery !== "novi") parameters.set("delivery", "direct");
  if (context.year) parameters.set("year", context.year);
  if (context.imdbId) parameters.set("imdbId", context.imdbId);
  if (Number.isInteger(context.seasonNumber)) parameters.set("season", String(context.seasonNumber));
  if (Number.isInteger(context.episodeNumber)) parameters.set("episode", String(context.episodeNumber));
  return parameters;
}

/**
 * Discover English subtitles for the playing file; object URLs are revoked on change.
 * "Try another subtitle" asks the server for the next-best one not yet shown for this file.
 */
export function useEnglishSubtitles(context: PlaybackContext | null | undefined, source: SubtitleSource): EnglishSubtitles {
  const { torrentId, fileId, assetId, delivery, pending } = source;
  const [subtitle, setSubtitle] = useState<SubtitleState>(() => ({ url: null, label: "English", status: context ? "Finding English subtitles…" : "Playback metadata is unavailable for subtitle search." }));
  const [trying, setTrying] = useState(false);
  const objectUrl = useRef<string | null>(null);
  const tried = useRef<string[]>([]);
  const retry = useRef<AbortController | null>(null);
  const show = useCallback((blob: Blob, headers: Headers) => {
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = URL.createObjectURL(blob);
    const id = headers.get("x-novi-subtitle-id");
    if (id && !tried.current.includes(id)) tried.current.push(id);
    const provider = subtitleProviderLabel(headers); const release = headers.get("x-novi-subtitle-release");
    setSubtitle({ url: objectUrl.current, label: `English · ${provider}`, status: `English subtitles ready · ${provider}${release ? ` · ${release}` : ""}` });
  }, []);
  useEffect(() => {
    if (!context || pending) return;
    const controller = new AbortController();
    tried.current = [];
    fetch(`/api/v1/subtitles/english?${subtitleParameters(context, { torrentId, fileId, assetId, delivery, pending })}`, { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      if (!response.ok) { const problem = await response.json() as { detail?: string }; throw new Error(problem.detail || "English subtitles are unavailable."); }
      show(await response.blob(), response.headers);
    }).catch((error) => { if (!controller.signal.aborted) setSubtitle({ url: null, label: "English unavailable", status: error instanceof Error ? error.message : "English subtitles are unavailable." }); });
    return () => {
      controller.abort(); retry.current?.abort(); setTrying(false);
      if (objectUrl.current) { URL.revokeObjectURL(objectUrl.current); objectUrl.current = null; }
    };
  }, [assetId, context, fileId, torrentId, pending, delivery, show]);
  const tryAnother = useCallback(() => {
    if (!context || pending || retry.current) return;
    const controller = new AbortController(); retry.current = controller;
    const parameters = subtitleParameters(context, { torrentId, fileId, assetId, delivery, pending });
    if (tried.current.length) parameters.set("tried", tried.current.slice(-20).join(","));
    setTrying(true);
    setSubtitle((current) => ({ ...current, status: "Finding another English subtitle…" }));
    fetch(`/api/v1/subtitles/english?${parameters}`, { method: "POST", signal: controller.signal, cache: "no-store" }).then(async (response) => {
      if (!response.ok) { const problem = await response.json() as { detail?: string }; throw new Error(problem.detail || "Another subtitle could not be loaded."); }
      show(await response.blob(), response.headers);
    }).catch((error) => {
      // A failed swap keeps the current subtitle.
      if (!controller.signal.aborted) setSubtitle((current) => ({ ...current, status: error instanceof Error ? error.message : "Another subtitle could not be loaded." }));
    }).finally(() => { if (retry.current === controller) { retry.current = null; setTrying(false); } });
  }, [assetId, context, delivery, fileId, pending, show, torrentId]);
  return { ...subtitle, tryAnother, canTryAnother: Boolean(context && subtitle.url), trying };
}

export function subtitleProviderLabel(headers: Headers) {
  if (headers.get("x-novi-subtitle-cache") === "hit") return "Novi cache";
  switch (headers.get("x-novi-subtitle-source")) {
    case "embedded": return "embedded in release";
    case "torbox-sidecar": return "included with release";
    case "subdl": return "SubDL";
    case "novi-cache": return "Novi cache";
    default: return "OpenSubtitles";
  }
}

async function renewSessionToken(id: string, signal: AbortSignal) { const response = await fetch(`/api/v1/playback/sessions/${encodeURIComponent(id)}/token`, { method: "POST", signal }); if (!response.ok) throw new Error("Playback token renewal failed."); return ((await response.json()) as { token: string }).token; }
function replaceToken(value: string, token: string) { const url = new URL(value, window.location.origin); url.searchParams.set("token", token); return `${url.pathname}${url.search}${url.hash}`; }
