import { acquireWatch, type RequestTarget } from "../acquisition-client";
import type { PlaybackContext } from "../playback-history";
import type { WatchPlaybackProps } from "./playback-target";
import { playbackSearchParams } from "../../modules/playback/href.ts";

export type SdrPlayback = WatchPlaybackProps & { href: string; sourceId: string; canonicalItemId: string };

/** Re-select media, rather than tone-mapping the failed HDR bytes. */
export async function findSdrPlayback(context: PlaybackContext, failedSource: string | undefined, durationSeconds: number | undefined | null, update: (message: string) => void, signal: AbortSignal, failedAssetId?: string) : Promise<SdrPlayback> {
  return findReplacement(context, failedSource, durationSeconds, update, signal, failedAssetId, false);
}

/** Choose a different TorBox file without enabling Novi delivery. */
export async function findCompatibleDirectPlayback(context: PlaybackContext, failedSource: string | undefined, durationSeconds: number | undefined | null, update: (message: string) => void, signal: AbortSignal, positionSeconds: number, excludedSources: string[] = [], rejectCurrent = false): Promise<SdrPlayback> {
  return findReplacement(context, failedSource, durationSeconds, update, signal, undefined, true, positionSeconds, excludedSources, rejectCurrent);
}

async function findReplacement(context: PlaybackContext, failedSource: string | undefined, durationSeconds: number | undefined | null, update: (message: string) => void, signal: AbortSignal, failedAssetId: string | undefined, directOnly: boolean, positionSeconds = 0, previousExclusions: string[] = [], rejectCurrent = false): Promise<SdrPlayback> {
  signal.throwIfAborted();
  const target: RequestTarget = context.mediaType === "series" && context.seasonNumber != null && context.episodeNumber != null
    ? { kind: "episode", seasonNumber: context.seasonNumber, episodeNumber: context.episodeNumber, episodeTvdbId: context.episodeTvdbId ?? undefined, episodeName: context.episodeName ?? undefined, ...(context.absoluteEpisode != null ? { absoluteNumber: context.absoluteEpisode } : {}) }
    : { kind: "title" };
  const remote = /^source_torbox_(\d+)_(\d+)$/.exec(failedSource ?? "");
  const currentExclusions = remote ? [`/watch/${remote[1]}/${remote[2]}`] : failedAssetId ? [`/watch/local/${failedAssetId}`] : [];
  const excludedSources = [...new Set([...previousExclusions, ...currentExclusions])].slice(0, 8);
  const href = await acquireWatch({ ...context, runtimeMinutes: durationSeconds && durationSeconds > 0 ? durationSeconds / 60 : null }, target, update, signal, {
    retryReason: directOnly ? rejectCurrent ? "version-switch" : "direct-recovery" : "hdr-recovery",
    previousJobId: remote?.[1], excludedSources,
    ...(directOnly ? { resume: false, directOnly: true, preferCompatible: !rejectCurrent, ...(rejectCurrent ? { rejectSource: failedSource } : {}) }
      : { preferSdr: true, preferCompatible: true }),
  });
  signal.throwIfAborted();
  const url = new URL(href, "https://novi.invalid");
  for (const [key, value] of playbackSearchParams(context, {})) url.searchParams.set(key, value);
  if (directOnly) {
    if (url.origin !== "https://novi.invalid" || !/^\/watch\/\d+\/\d+$/.test(url.pathname)) throw new Error("No compatible direct TorBox copy was found.");
    if (excludedSources.includes(url.pathname)) throw new Error("Novi selected a previously failed source.");
    url.searchParams.delete("delivery");
  }
  const contextualHref = url.pathname + url.search;
  const response = await fetch("/api/v1/playback/resolve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ href: contextualHref }), signal });
  const replacement = await response.json() as WatchPlaybackProps & { detail?: string };
  signal.throwIfAborted();
  const expected = context.mediaType === "series" && context.seasonNumber != null && context.episodeNumber != null ? `item_series_tvdb_${context.tvdbId}_s${context.seasonNumber}_e${context.episodeNumber}` : `item_${context.mediaType}_tvdb_${context.tvdbId}`;
  if (!response.ok || !replacement.sourceId || replacement.canonicalItemId !== expected || replacement.sourceId === failedSource) throw new Error(replacement.detail || (directOnly ? "Novi could not prepare a different compatible TorBox copy for this title. Try again later." : "Novi could not prepare a different SDR copy for this title. Try again later."));
  if (directOnly) {
    url.searchParams.set("resumeSource", "1");
    url.searchParams.set("resumePosition", String(positionSeconds));
  }
  return { ...replacement, ...(directOnly ? { preferCompatibleDelivery:false, resumePositionSeconds:positionSeconds } : {}), sourceId: replacement.sourceId, canonicalItemId: expected, href: url.pathname + url.search };
}
