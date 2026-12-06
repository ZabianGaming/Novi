import type { Edition } from "@/modules/acquisition/saved-media-types";
import { previousPlaybackSource } from "./resume-source";
import { fetchWithTorBoxRetry } from "./torbox-retry";
import { abortableDelay } from "./browser-timers.ts";
import { WATCH_PROGRESS_TYPE, readWatchProgress, type WatchRetryReason } from "../modules/acquisition/watch-progress.ts";
import { clientDeviceId, measuredWebDeviceForPlayback } from "./client-device";
import type { PlaybackContext } from "./playback-history";
import { getActiveAccount } from "@/modules/accounts/client";

export interface ActionTitle { runtimeMinutes?: number | null; seasonEpisodeCounts?: Record<number, number>; tvdbId: number; mediaType: "series" | "movie"; name: string; year: string | null; releaseDate?: string | null; imdbId?: string | null; imageUrl?: string | null; overview?: string | null; isAnime?: boolean; }
export interface RequestTarget { runtimeMinutes?: number | null; kind: "title" | "season" | "episode"; seasonNumber?: number; episodeNumber?: number; absoluteNumber?: number | null; episodeTvdbId?: number; episodeName?: string; }
export interface EpisodeActionTarget extends RequestTarget { kind: "episode"; seasonNumber: number; episodeNumber: number; absoluteNumber?: number | null; episodeTvdbId: number; episodeName: string; releaseDate?: string | null; }
type AcquisitionRetry = { retryReason?: WatchRetryReason; previousJobId?: string | null };

/** Quiet, read-only discovery. Playback never depends on this request succeeding. */
export async function prepareWatch(title: ActionTitle, target: RequestTarget, signal?: AbortSignal) {
  if (target.kind === "season" || title.mediaType === "series" && target.kind !== "episode") return;
  try {
    const device = await measuredWebDeviceForPlayback();
    const registered = await fetch("/api/v1/devices/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(device), signal });
    if (!registered.ok) return;
    await fetch("/api/v1/acquisition/watch", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...acquisitionBody(title, target), directOnly: true, phase: "prepare" }), signal });
  } catch { /* Speculative discovery must not surface playback errors. */ }
}

export async function acquireWatch(title: ActionTitle, target: RequestTarget, update: (message: string) => void, signal?: AbortSignal, options: AcquisitionRetry & { edition?: Exclude<Edition, "unknown">; savedVersionId?: string; rejectSource?: string; download?:boolean; resume?:boolean; directOnly?:boolean; preferCompatible?: boolean; preferSdr?: boolean; excludedSources?: string[]; onDeviceRegistered?: (deviceId: string) => void } = {}) {
  const device = await measuredWebDeviceForPlayback();
  update("Checking playback capabilities...");
  const registered = await fetch("/api/v1/devices/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(device), signal });
  if (!registered.ok) throw new Error("Novi could not register this playback device. Try again.");
  options.onDeviceRegistered?.(device.id);
  const body = { ...acquisitionBody(title, target), edition: options.edition, ...(options.savedVersionId ? { savedVersionId: options.savedVersionId } : {}), download: options.download === true, directOnly:options.directOnly === true, preferCompatible: options.preferCompatible === true, preferSdr: options.preferSdr === true, excludedSources: [...(options.excludedSources ?? [])] };
  if (options.rejectSource) {
    update("Removing this version from future selections…");
    const rejected = await fetchWithTorBoxRetry("/api/v1/acquisition/watch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, phase: "reject", rejectSource: options.rejectSource }), signal }, update);
    if (!rejected.ok) { const problem = await rejected.json().catch(() => null) as { detail?: string } | null; throw new Error(problem?.detail || "Novi could not save this version rejection. Try again."); }
  }
  if (!options.edition && !options.savedVersionId && options.resume !== false && !options.preferSdr && !options.excludedSources?.length && target.kind !== "season") {
    update("Checking your previously watched file…");
    const previous = await previousPlaybackSource({ tvdbId:title.tvdbId, mediaType:title.mediaType, seasonNumber:target.seasonNumber, episodeNumber:target.episodeNumber },device.id,update,signal);
    if (previous) { update("Checking the saved file for this device…"); return previous; }
  }
  update("Finding a playable copy…");
  let payload: WatchPayload;
  try { payload = await postWatch({ ...body, phase: "acquire", retryReason: options.retryReason, previousJobId: options.previousJobId }, signal, update); }
  catch (error) {
    // Busy search sources usually answer again within a minute or two: wait once, visibly, then search again.
    if (!(error instanceof WatchRequestError) || error.code !== "search_sources_busy" || !error.retryAfter || error.retryAfter > SOURCES_BUSY_AUTO_RETRY_SECONDS) throw error;
    await waitForSources(error.retryAfter, update, signal);
    payload = await postWatch({ ...body, phase: "acquire", retryReason: "sources-busy", previousJobId: options.previousJobId }, signal, update);
  }
  if (payload.streamHref) return payload.streamHref;
  if (options.savedVersionId) throw new Error(payload.detail || "This version is not ready. Choose another version or use normal Watch.");
  update(payload.detail || "TorBox is preparing the selected release…");
  return pollWatch(title, target, payload, update, body, signal);
}

/** The longest wait Watch Now sits through for busy search sources before handing the decision back to the viewer. */
export const SOURCES_BUSY_AUTO_RETRY_SECONDS = 120;

/** A failed Watch Now request; the message is written for the viewer. */
export class WatchRequestError extends Error {
  constructor(message: string, readonly code: string | null, readonly retryAfter: number | null) { super(message); this.name = "WatchRequestError"; }
}

/** Count down in the playback status so the viewer can see Novi is waiting, not stuck. */
export async function waitForSources(seconds: number, update: (message: string) => void, signal?: AbortSignal, wait = abortableDelay) {
  for (let left = Math.ceil(seconds); left > 0; left -= 1) {
    update(`Some search sources are busy right now. This is temporary. Searching again in ${left} second${left === 1 ? "" : "s"}…`);
    await wait(1000, signal);
  }
  update("Searching again for a playable copy…");
}

type WatchPayload = { state?: string; streamHref?: string; detail?: string; jobId?: string | null; progress?: number; rejectedSource?: string };

async function pollWatch(title: ActionTitle, target: RequestTarget, initial: WatchPayload, update: (message: string) => void, retryBody = acquisitionBody(title, target), signal?: AbortSignal) {
  let payload = initial;
  let rejectedReleases = 0;
  let missingRetries = 0;
  let missingChecks = 0;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    signal?.throwIfAborted();
    if (payload.streamHref) return payload.streamHref;
    // Process POST responses too: a rejected HDR file is incompatible, not a
    // deleted copy. Polling it with its new exclusion would manufacture a miss.
    if (payload.state === "incompatible") {
      if (rejectedReleases >= 4) throw new Error("directOnly" in retryBody && retryBody.directOnly ? "None of the copies checked could play directly on this device. Novi stopped after several attempts. Try again later for other releases." : "Novi could not find a compatible playable release after several attempts. Try a different streaming preference or try again later.");
      if (payload.rejectedSource && !retryBody.excludedSources.includes(payload.rejectedSource)) retryBody.excludedSources.push(payload.rejectedSource);
      rejectedReleases += 1;
      missingChecks = 0;
      update(`Searching for a compatible release (${rejectedReleases}/5)…`);
      payload = await postWatch({ ...retryBody, phase: "acquire", retryReason: "incompatible-file", previousJobId: payload.jobId }, signal, update);
      continue;
    }
    // A new job can be absent from provider metadata briefly. Confirm absence
    // across three polls before starting a bounded reacquisition attempt.
    if (payload.state === "missing" && missingChecks >= 3) {
      if (missingRetries >= 2) throw new Error("TorBox has not made the selected release available after several checks. Try starting playback again shortly.");
      missingRetries += 1;
      missingChecks = 0;
      update("TorBox has not made this copy available. Searching for another cached release…");
      payload = await postWatch({ ...retryBody, phase: "acquire", retryReason: "missing-job", previousJobId: payload.jobId }, signal, update);
      continue;
    }
    await abortableDelay(3_000, signal);
    const parameters = new URLSearchParams({ title: title.name, mediaType: title.mediaType, tvdbId: String(title.tvdbId) });
    if ("download" in retryBody && retryBody.download) parameters.set("download", "1");
    if ("directOnly" in retryBody && retryBody.directOnly) parameters.set("directOnly", "1");
    if ("preferCompatible" in retryBody && retryBody.preferCompatible) parameters.set("preferCompatible", "1");
    if (retryBody.preferSdr) parameters.set("preferSdr", "1");
    if (retryBody.deviceId) parameters.set("deviceId", retryBody.deviceId);
    if (retryBody.excludedSources.length) parameters.set("excludedSources", JSON.stringify(retryBody.excludedSources));
    if (title.isAnime) parameters.set("isAnime", "1");
    if (title.year) parameters.set("year", title.year);
    if (payload.jobId) parameters.set("jobId", payload.jobId);
    if ("edition" in retryBody && typeof retryBody.edition === "string") parameters.set("edition", retryBody.edition);
    if (retryBody.runtimeMinutes) parameters.set("runtimeMinutes", String(retryBody.runtimeMinutes));
    if (retryBody.seasonEpisodeCount) parameters.set("seasonEpisodeCount", String(retryBody.seasonEpisodeCount));
    if (Number.isInteger(target.seasonNumber)) parameters.set("season", String(target.seasonNumber));
    if (Number.isInteger(target.episodeNumber)) parameters.set("episode", String(target.episodeNumber));
    if (target.episodeName) parameters.set("episodeName", target.episodeName);
    if (Number.isInteger(target.absoluteNumber)) parameters.set("absoluteEpisode", String(target.absoluteNumber));
    const status = await fetchWithTorBoxRetry(`/api/v1/acquisition/watch?${parameters}`, { cache: "no-store", signal }, update);
    const next = await status.json() as WatchPayload;
    if (!status.ok) throw new Error(next.detail || "Playback status is unavailable.");
    missingChecks = next.state === "missing" ? missingChecks + 1 : 0;
    // Follow a fallback/replacement job instead of polling the old ID forever.
    payload = { ...next, jobId: next.jobId ?? payload.jobId };
    if (payload.streamHref) return payload.streamHref;
    update(next.state === "missing" ? "Waiting for TorBox to publish the selected copy…" : next.progress === undefined ? next.detail || "TorBox is preparing the release…" : `${next.detail || "TorBox is preparing the release."} ${Math.round(next.progress * 100)}%`);
  }
  throw new Error("TorBox is still preparing this title. Try again shortly.");
}

async function postWatch(body: ReturnType<typeof acquisitionBody> & AcquisitionRetry & { phase: "torbox" | "acquire" }, signal?: AbortSignal, update: (message: string) => void = () => undefined): Promise<WatchPayload> {
  let attempted = false;
  const response = await fetchWithTorBoxRetry("/api/v1/acquisition/watch", { method: "POST", headers: { "content-type": "application/json", accept: WATCH_PROGRESS_TYPE }, body: JSON.stringify(body), signal }, update,
    { fetcher: async (input, init) => {
      const request = attempted ? { ...init, body: JSON.stringify({ ...body, retryReason: "torbox-temporary" }) } : init;
      attempted = true;
      return readWatchProgress(await fetch(input, request), update);
    } });
  const payload = await response.json() as WatchPayload & { type?: string; retryAfterSeconds?: number };
  if (!response.ok) {
    const header = Number(response.headers.get("retry-after"));
    throw new WatchRequestError(payload.detail || "Novi could not start Watch Now.", payload.type?.split("/").pop() ?? null,
      Number.isFinite(header) && header > 0 ? header : payload.retryAfterSeconds ?? null);
  }
  if (payload.rejectedSource && !body.excludedSources.includes(payload.rejectedSource)) body.excludedSources.push(payload.rejectedSource);
  return payload;
}

export function contextFor(title: ActionTitle, target: RequestTarget): PlaybackContext { return { ...(title.isAnime ? { isAnime: true } : {}), ...(target.absoluteNumber != null ? { absoluteEpisode: target.absoluteNumber } : {}), tvdbId: title.tvdbId, mediaType: title.mediaType, name: title.name, year: title.year, imdbId: title.imdbId ?? null, seasonNumber: target.seasonNumber ?? null, episodeNumber: target.episodeNumber ?? null, episodeTvdbId: target.episodeTvdbId ?? null, episodeName: target.episodeName ?? null, imageUrl: title.imageUrl ?? null }; }
function acquisitionBody(title: ActionTitle, target: RequestTarget) { const suffix = target.kind === "season" ? ` S${String(target.seasonNumber).padStart(2, "0")}` : target.kind === "episode" ? ` S${String(target.seasonNumber).padStart(2, "0")}E${String(target.episodeNumber).padStart(2, "0")}` : title.mediaType === "movie" && title.year ? ` ${title.year}` : ""; return { preferSdr: false, deviceId: clientDeviceId(), excludedSources: [] as string[], tvdbId: title.tvdbId, mediaType: title.mediaType, title: title.name, year: title.year, imdbId: title.imdbId ?? null, scope: scopeLabel(target), query: `${title.name}${suffix}`, season: target.seasonNumber ?? null, episode: target.episodeNumber ?? null, absoluteEpisode: target.absoluteNumber ?? null, episodeName: target.episodeName ?? null, runtimeMinutes: [target.runtimeMinutes, title.runtimeMinutes].find((minutes): minutes is number => typeof minutes === "number" && minutes > 0) ?? null, seasonEpisodeCount: title.seasonEpisodeCounts?.[target.seasonNumber ?? -1] ?? null, isAnime: title.isAnime === true, userId: getActiveAccount().id }; }
function scopeLabel(target: RequestTarget) { return target.kind === "season" ? `season ${target.seasonNumber}` : target.kind === "episode" ? `season ${target.seasonNumber}, episode ${target.episodeNumber}` : "title"; }
