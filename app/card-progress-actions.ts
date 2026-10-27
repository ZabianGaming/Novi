import type { CatalogItem } from "@/modules/tvdb/client";
import { isUpcomingRelease } from "@/modules/tvdb/release";
import { fetchTitleDetail } from "./recommendations-client";
import { contextFor, type RequestTarget } from "./acquisition-client";
import { playbackKey, readPlaybackHistory, setPlaybackWatchedMany, syncPlaybackHistory, type PlaybackContext } from "./playback-history";
import type { PlaybackHistoryItem } from "./playback-history";
import type { ContinueDismissals } from "@/modules/playback/continue-dismissals";
import { resolveContinueWatching } from "./home-personal-rows";

export interface CardActionState { canMarkWatched: boolean; canMarkUnwatched: boolean; inContinueWatching: boolean }

/** Read on menu opening/actions, never by polling or for every closed card. */
export async function cardActionState(item: CatalogItem, history: PlaybackHistoryItem[], dismissals: ContinueDismissals, target?: RequestTarget, loadDetail = fetchTitleDetail): Promise<CardActionState> {
  const rows = history.filter(row => row.mediaType === item.mediaType && row.tvdbId === item.tvdbId);
  const selected = target?.kind === "episode" ? rows.filter(row => row.seasonNumber === target.seasonNumber && row.episodeNumber === target.episodeNumber) : rows;
  const detail = item.mediaType === "series" && rows.some(row => row.completed) ? await loadDetail("series", item.tvdbId) : null;
  const released = detail?.seasons.flatMap(season => season.episodes).filter(episode => episode.seasonNumber > 0 && !isUpcomingRelease({ releaseDate: episode.aired })) ?? [];
  const fullyWatched = item.mediaType === "series" && target?.kind !== "episode"
    ? released.length > 0 && released.every(episode => rows.some(row => row.completed && row.seasonNumber === episode.seasonNumber && row.episodeNumber === episode.episodeNumber))
    : selected.some(row => row.completed);
  const continuation = await resolveContinueWatching(rows, [item], async () => detail, undefined, dismissals);
  return { canMarkWatched: !fullyWatched, canMarkUnwatched: selected.some(row => row.completed || row.positionSeconds > 0), inContinueWatching: continuation.length > 0 };
}

export async function markCardWatched(item: CatalogItem, completed: boolean, userId: string, target?: RequestTarget) {
  let contexts: PlaybackContext[];
  if (item.mediaType === "movie" || target?.kind === "episode") contexts = [contextFor(item, target ?? { kind: "title" })];
  else {
    const detail = await fetchTitleDetail("series", item.tvdbId);
    if (!detail) throw new Error("Episodes could not be loaded. Try again.");
    contexts = detail.seasons.flatMap(season => season.episodes).filter(episode => episode.seasonNumber > 0 && !isUpcomingRelease({ releaseDate: episode.aired })).map(episode => contextFor(item, { kind: "episode", seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber, episodeTvdbId: episode.tvdbId, episodeName: episode.name }));
    if (!completed) contexts.push(...readPlaybackHistory().filter(row => row.mediaType === "series" && row.tvdbId === item.tvdbId));
  }
  contexts = [...new Map(contexts.map(context => [playbackKey(context), context])).values()];
  if (!contexts.length) throw new Error("No released episodes are available to mark.");
  for (let start = 0; start < contexts.length; start += 500) {
    if (!await setPlaybackWatchedMany(contexts.slice(start, start + 500), completed, userId)) {
      await syncPlaybackHistory();
      throw new Error("The watched state could not be saved. Check your connection and try again.");
    }
  }
}
