import { useEffect, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { PlaybackContext } from "../playback-history";

type RenewableDelivery = { id: string | null; url: string; delivery?: "torbox-direct" | "novi"; refreshAfterSeconds?: number };
export type SubtitleState = { url: string | null; status: string; label: string };

/** Report position and pause state for a server playback session, including on page exit. */
export function useSessionHeartbeat(video: RefObject<HTMLVideoElement | null>, sessionId: string | null | undefined) {
  useEffect(() => {
    if (!sessionId) return; let sequence = 0;
    const heartbeat = (event?: Event) => { const media = video.current; if (!media || media.readyState < 1 || media.error) return; sequence += 1; void fetch(`/api/v1/playback/sessions/${sessionId}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ sequence, positionSeconds: media.currentTime || 0, paused: media.paused }), ...((event?.type === "pagehide" || event?.type === "visibilitychange") && typeof Request !== "undefined" && "keepalive" in Request.prototype ? { keepalive: true } : {}) }).catch(() => undefined); };
    const timer = setInterval(heartbeat, 10_000);
    const media = video.current;
    const events = ["playing", "pause", "seeked", "ended"];
    for (const event of events) media?.addEventListener(event, heartbeat);
    window.addEventListener("pagehide", heartbeat);
    const hidden = (event: Event) => { if (document.visibilityState === "hidden") heartbeat(event); };
    document.addEventListener("visibilitychange", hidden);
    return () => { clearInterval(timer); for (const event of events) media?.removeEventListener(event, heartbeat); window.removeEventListener("pagehide", heartbeat); document.removeEventListener("visibilitychange", hidden); };
  }, [video, sessionId]);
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

/** Discover English subtitles for the playing file; the object URL is revoked on change. */
export function useEnglishSubtitles(context: PlaybackContext | null | undefined, source: { torrentId: string | null | undefined; fileId: string | null | undefined; assetId: string | null | undefined; delivery: string | undefined; pending: boolean }) {
  const { torrentId, fileId, assetId, delivery, pending } = source;
  const [subtitle, setSubtitle] = useState<SubtitleState>(() => ({ url: null, label: "English", status: context ? "Finding English subtitles…" : "Playback metadata is unavailable for subtitle search." }));
  useEffect(() => {
    if (!context || pending) return;
    const controller = new AbortController();
    let objectUrl: string | null = null;
    const parameters = new URLSearchParams({ tvdbId: String(context.tvdbId), mediaType: context.mediaType, title: context.name });
    if (torrentId) parameters.set("torrentId", torrentId);
    if (fileId) parameters.set("fileId", fileId);
    if (assetId) parameters.set("assetId", assetId);
    if (!assetId && delivery !== "novi") parameters.set("delivery", "direct");
    if (context.year) parameters.set("year", context.year);
    if (context.imdbId) parameters.set("imdbId", context.imdbId);
    if (Number.isInteger(context.seasonNumber)) parameters.set("season", String(context.seasonNumber));
    if (Number.isInteger(context.episodeNumber)) parameters.set("episode", String(context.episodeNumber));
    fetch(`/api/v1/subtitles/english?${parameters}`, { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      if (!response.ok) { const problem = await response.json() as { detail?: string }; throw new Error(problem.detail || "English subtitles are unavailable."); }
      objectUrl = URL.createObjectURL(await response.blob());
      const provider = subtitleProviderLabel(response.headers);
      setSubtitle({ url: objectUrl, label: `English · ${provider}`, status: `English subtitles ready · ${provider}` });
    }).catch((error) => { if (!controller.signal.aborted) setSubtitle({ url: null, label: "English unavailable", status: error instanceof Error ? error.message : "English subtitles are unavailable." }); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [assetId, context, fileId, torrentId, pending, delivery]);
  return subtitle;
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
