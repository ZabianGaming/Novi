import { acquireWatch, type RequestTarget } from "../acquisition-client";
import type { PlaybackContext } from "../playback-history";
import type { WatchPlaybackProps } from "./playback-target";
import { playbackSearchParams } from "../../modules/playback/href.ts";

export type SdrPlayback = WatchPlaybackProps & { href: string; sourceId: string; canonicalItemId: string };

/** Re-select media, rather than tone-mapping the failed HDR bytes. */
export async function findSdrPlayback(context: PlaybackContext, failedSource: string | undefined, durationSeconds: number | undefined | null, update: (message: string) => void, signal: AbortSignal, failedAssetId?: string) : Promise<SdrPlayback> {
  signal.throwIfAborted();
  const target: RequestTarget = context.mediaType === "series" && context.seasonNumber != null && context.episodeNumber != null
    ? { kind: "episode", seasonNumber: context.seasonNumber, episodeNumber: context.episodeNumber, episodeTvdbId: context.episodeTvdbId ?? undefined, episodeName: context.episodeName ?? undefined, ...(context.absoluteEpisode != null ? { absoluteNumber: context.absoluteEpisode } : {}) }
    : { kind: "title" };
  const remote = /^source_torbox_(\d+)_(\d+)$/.exec(failedSource ?? "");
  const excludedSources = remote ? [`/watch/${remote[1]}/${remote[2]}`] : failedAssetId ? [`/watch/local/${failedAssetId}`] : [];
  const href = await acquireWatch({ ...context, runtimeMinutes: durationSeconds && durationSeconds > 0 ? durationSeconds / 60 : null }, target, update, signal, { preferSdr: true, preferCompatible: true, excludedSources });
  signal.throwIfAborted();
  const url = new URL(href, "https://novi.invalid");
  for (const [key, value] of playbackSearchParams(context, {})) url.searchParams.set(key, value);
  const contextualHref = url.pathname + url.search;
  const response = await fetch("/api/v1/playback/resolve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ href: contextualHref }), signal });
  const replacement = await response.json() as WatchPlaybackProps & { detail?: string };
  signal.throwIfAborted();
  const expected = context.mediaType === "series" && context.seasonNumber != null && context.episodeNumber != null ? `item_series_tvdb_${context.tvdbId}_s${context.seasonNumber}_e${context.episodeNumber}` : `item_${context.mediaType}_tvdb_${context.tvdbId}`;
  if (!response.ok || !replacement.sourceId || replacement.canonicalItemId !== expected || replacement.sourceId === failedSource) throw new Error(replacement.detail || "Novi could not prepare a different SDR copy for this title. Try again later.");
  return { ...replacement, sourceId: replacement.sourceId, canonicalItemId: expected, href: contextualHref };
}
