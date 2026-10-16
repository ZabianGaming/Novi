import { clientDeviceId, measuredWebDevice } from "./client-device";
import type { PlaybackContext } from "./playback-history";
import { getActiveAccount } from "@/modules/accounts/client";

export interface ActionTitle { runtimeMinutes?: number | null; seasonEpisodeCounts?: Record<number, number>; tvdbId: number; mediaType: "series" | "movie"; name: string; year: string | null; releaseDate?: string | null; imdbId?: string | null; imageUrl?: string | null; overview?: string | null; isAnime?: boolean; }
export interface RequestTarget { runtimeMinutes?: number | null; kind: "title" | "season" | "episode"; seasonNumber?: number; episodeNumber?: number; absoluteNumber?: number | null; episodeTvdbId?: number; episodeName?: string; }
export interface EpisodeActionTarget extends RequestTarget { kind: "episode"; seasonNumber: number; episodeNumber: number; absoluteNumber?: number | null; episodeTvdbId: number; episodeName: string; releaseDate?: string | null; }

export async function acquireWatch(title: ActionTitle, target: RequestTarget, update: (message: string) => void, signal?: AbortSignal, options: { preferCompatible?: boolean } = {}) {
  const device = measuredWebDevice();
  update("Checking playback capabilities...");
  const registered = await fetch("/api/v1/devices/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(device), signal });
  if (!registered.ok) throw new Error("Novi could not register this playback device. Try again.");
  const body = { ...acquisitionBody(title, target), preferCompatible: options.preferCompatible === true };
  update("Checking the Novi library for a local file…");
  let payload = await postWatch({ ...body, phase: "local" }, signal);
  if (payload.streamHref) return payload.streamHref;

  update("Checking TorBox for an existing copy…");
  payload = await postWatch({ ...body, phase: "torbox" }, signal);
  if (payload.streamHref) return payload.streamHref;
  if (payload.state === "preparing") {
    update(payload.detail || "TorBox already has this title and is preparing it…");
    return pollWatch(title, target, payload, update, body, signal);
  }

  update(`Searching indexers and checking TorBox’s cache for ${scopeLabel(target)}…`);
  payload = await postWatch({ ...body, phase: "acquire" }, signal);
  if (payload.streamHref) return payload.streamHref;
  update(payload.detail || "TorBox is preparing the selected release…");
  return pollWatch(title, target, payload, update, body, signal);
}

type WatchPayload = { state?: string; streamHref?: string; detail?: string; jobId?: string | null; progress?: number; rejectedSource?: string };

async function pollWatch(title: ActionTitle, target: RequestTarget, initial: WatchPayload, update: (message: string) => void, retryBody = acquisitionBody(title, target), signal?: AbortSignal) {
  let payload = initial;
  let rejectedReleases = 0;
  let missingRetries = 0;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await delay(3_000, signal);
    const parameters = new URLSearchParams({ title: title.name, mediaType: title.mediaType });
    if (retryBody.deviceId) parameters.set("deviceId", retryBody.deviceId);
    if (retryBody.excludedSources.length) parameters.set("excludedSources", JSON.stringify(retryBody.excludedSources));
    if (title.isAnime) parameters.set("isAnime", "1");
    if (title.year) parameters.set("year", title.year);
    if (payload.jobId) parameters.set("jobId", payload.jobId);
    if (retryBody.runtimeMinutes) parameters.set("runtimeMinutes", String(retryBody.runtimeMinutes));
    if (retryBody.seasonEpisodeCount) parameters.set("seasonEpisodeCount", String(retryBody.seasonEpisodeCount));
    if (Number.isInteger(target.seasonNumber)) parameters.set("season", String(target.seasonNumber));
    if (Number.isInteger(target.episodeNumber)) parameters.set("episode", String(target.episodeNumber));
    if (Number.isInteger(target.absoluteNumber)) parameters.set("absoluteEpisode", String(target.absoluteNumber));
    const status = await fetch(`/api/v1/acquisition/watch?${parameters}`, { cache: "no-store", signal });
    const next = await status.json() as { state?: string; streamHref?: string; detail?: string; progress?: number; rejectedSource?: string };
    if (!status.ok) throw new Error(next.detail || "Playback status is unavailable.");
    if (next.state === "missing") {
      if (missingRetries >= 2) throw new Error("The TorBox copy keeps disappearing. Try starting playback again shortly.");
      missingRetries += 1;
      update("The previous TorBox copy is no longer available. Searching for another cached release…");
      payload = await postWatch({ ...retryBody, phase: "acquire" }, signal);
      if (payload.streamHref) return payload.streamHref;
      continue;
    }
    if (next.state === "incompatible") {
      if (rejectedReleases >= 4) throw new Error("Novi could not find a compatible playable release after several attempts. Try a different streaming preference or try again later.");
      if (next.rejectedSource && !retryBody.excludedSources.includes(next.rejectedSource)) retryBody.excludedSources.push(next.rejectedSource);
      rejectedReleases += 1;
      update(`Searching for a compatible release (${rejectedReleases}/5)…`);
      payload = await postWatch({ ...retryBody, phase: "acquire" }, signal);
      if (payload.streamHref) return payload.streamHref;
      continue;
    }
    if (next.streamHref) return next.streamHref;
    update(next.progress === undefined ? next.detail || "TorBox is preparing the release…" : `${next.detail || "TorBox is preparing the release."} ${Math.round(next.progress * 100)}%`);
  }
  throw new Error("TorBox is still preparing this title. Try again shortly.");
}

async function postWatch(body: ReturnType<typeof acquisitionBody> & { phase: "local" | "torbox" | "acquire" }, signal?: AbortSignal): Promise<WatchPayload> {
  const response = await fetch("/api/v1/acquisition/watch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
  const payload = await response.json() as WatchPayload;
  if (!response.ok) throw new Error(payload.detail || "Novi could not start Watch Now.");
  if (payload.rejectedSource && !body.excludedSources.includes(payload.rejectedSource)) body.excludedSources.push(payload.rejectedSource);
  return payload;
}

export function contextFor(title: ActionTitle, target: RequestTarget): PlaybackContext { return { tvdbId: title.tvdbId, mediaType: title.mediaType, name: title.name, year: title.year, imdbId: title.imdbId ?? null, seasonNumber: target.seasonNumber ?? null, episodeNumber: target.episodeNumber ?? null, episodeTvdbId: target.episodeTvdbId ?? null, episodeName: target.episodeName ?? null, imageUrl: title.imageUrl ?? null }; }
function acquisitionBody(title: ActionTitle, target: RequestTarget) { const suffix = target.kind === "season" ? ` S${String(target.seasonNumber).padStart(2, "0")}` : target.kind === "episode" ? ` S${String(target.seasonNumber).padStart(2, "0")}E${String(target.episodeNumber).padStart(2, "0")}` : title.mediaType === "movie" && title.year ? ` ${title.year}` : ""; return { deviceId: clientDeviceId(), excludedSources: [] as string[], tvdbId: title.tvdbId, mediaType: title.mediaType, title: title.name, year: title.year, imdbId: title.imdbId ?? null, scope: scopeLabel(target), query: `${title.name}${suffix}`, season: target.seasonNumber ?? null, episode: target.episodeNumber ?? null, absoluteEpisode: target.absoluteNumber ?? null, runtimeMinutes: target.runtimeMinutes ?? title.runtimeMinutes ?? null, seasonEpisodeCount: title.seasonEpisodeCounts?.[target.seasonNumber ?? -1] ?? null, isAnime: title.isAnime === true, userId: getActiveAccount().id }; }
function scopeLabel(target: RequestTarget) { return target.kind === "season" ? `season ${target.seasonNumber}` : target.kind === "episode" ? `season ${target.seasonNumber}, episode ${target.episodeNumber}` : "title"; }
function delay(milliseconds: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const cancel = () => { clearTimeout(timer); reject(signal?.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", cancel); resolve(); }, milliseconds);
    signal?.addEventListener("abort", cancel, { once: true });
  });
}
