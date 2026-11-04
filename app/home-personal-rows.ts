import type { CatalogItem } from "@/modules/tvdb/client";
import type { WatchlistItem } from "@/modules/watchlist/store";
import type { ActionTitle, EpisodeActionTarget, RequestTarget } from "./acquisition-client";
import { playbackKey, resumable, type PlaybackHistoryItem } from "./playback-history";
import { fetchTitleDetail } from "./recommendations-client";
import { isUpcomingRelease } from "@/modules/tvdb/release";
import { continueDismissed, type ContinueDismissals } from "@/modules/playback/continue-dismissals";

export interface ContinueItem { id: string; tvdbId: number; mediaType: CatalogItem["mediaType"]; name: string; imageUrl: string | null; year: string | null; label: string; detail: string; progress: number | null; positionSeconds: number | null; title: ActionTitle; target: RequestTarget }
export async function resolveContinueWatching(history: PlaybackHistoryItem[], catalog: CatalogItem[], loadDetail = fetchTitleDetail, loadLocal = fetchLocalEpisodeKeys, dismissals: ContinueDismissals = {}): Promise<ContinueItem[]> {
  const latest = [...history].sort((left, right) => Date.parse(right.watchedAt) - Date.parse(left.watchedAt));
  const groups = [...new Map(latest.map((item) => [`${item.mediaType}:${item.tvdbId}`, latest.filter((candidate) => candidate.mediaType === item.mediaType && candidate.tvdbId === item.tvdbId)])).entries()].filter(([, rows]) => !continueDismissed(rows[0], dismissals)).slice(0, 20);
  const items = await Promise.all(groups.map(async ([, titleHistory]): Promise<ContinueItem | null> => {
    const recent = titleHistory[0];
    if (continueDismissed(recent, dismissals)) return null;
    const catalogItem = catalog.find((item) => item.mediaType === recent.mediaType && item.tvdbId === recent.tvdbId);
    if (recent.mediaType === "movie") {
      const progress = titleHistory.find(resumable);
      if (!progress?.playbackHref) return null;
      const metadata = await loadDetail("movie", progress.tvdbId);
      const title: ActionTitle = { tvdbId: progress.tvdbId, mediaType: "movie", name: progress.name, year: progress.year, releaseDate: metadata?.releaseDate, imdbId: progress.imdbId, imageUrl: progress.imageUrl || catalogItem?.imageUrl || metadata?.imageUrl || null, isAnime: metadata?.genres.some((genre) => genre.toLowerCase() === "anime") };
      return { id: progress.key, tvdbId: progress.tvdbId, mediaType: "movie", name: progress.name, imageUrl: title.imageUrl || null, year: progress.year, label: "Resume movie", detail: `${progressPercent(progress)}% watched`, progress: progressPercent(progress), positionSeconds: progress.positionSeconds, title, target: { kind: "title" } };
    }
    const progress = titleHistory.find(resumable);
    if (progress?.playbackHref) {
      const metadata = await loadDetail("series", progress.tvdbId);
      const episode = metadata?.seasons.flatMap((season) => season.episodes).find((item) => item.seasonNumber === progress.seasonNumber && item.episodeNumber === progress.episodeNumber);
      const title: ActionTitle = { tvdbId: progress.tvdbId, mediaType: "series", name: progress.name, year: progress.year, releaseDate: metadata?.releaseDate, imdbId: progress.imdbId || metadata?.imdbId, imageUrl: progress.imageUrl || catalogItem?.imageUrl || metadata?.imageUrl || null, isAnime: metadata?.genres.some((genre) => genre.toLowerCase() === "anime") };
      const target: EpisodeActionTarget = { kind: "episode", seasonNumber: progress.seasonNumber!, episodeNumber: progress.episodeNumber!, absoluteNumber: episode?.absoluteNumber, episodeTvdbId: progress.episodeTvdbId || episode?.tvdbId || 0, episodeName: progress.episodeName || episode?.name || `Episode ${progress.episodeNumber}`, releaseDate: episode?.aired };
      return { id: progress.key, tvdbId: progress.tvdbId, mediaType: "series", name: progress.name, imageUrl: title.imageUrl || null, year: progress.year, label: "Resume episode", detail: `S${progress.seasonNumber} E${progress.episodeNumber}${episode?.absoluteNumber !== null && episode?.absoluteNumber !== undefined ? ` · Absolute ${episode.absoluteNumber}` : ""} · ${target.episodeName}`, progress: progressPercent(progress), positionSeconds: progress.positionSeconds, title, target };
    }
    if (!titleHistory.some((item) => item.completed)) return null;
    const detail = await loadDetail("series", recent.tvdbId);
    if (!detail) return null;
    const local = await loadLocal(detail.tvdbId);
    const completed = new Set(titleHistory.filter((item) => item.completed).map((item) => item.key));
    const episodes = detail.seasons.flatMap((season) => season.episodes).filter((episode) => episode.seasonNumber > 0 && (!isUpcomingRelease({ releaseDate: episode.aired }) || local.has(`${episode.seasonNumber}:${episode.episodeNumber}`))).sort((left, right) => left.seasonNumber - right.seasonNumber || left.episodeNumber - right.episodeNumber);
    const next = episodes.find((episode) => !completed.has(playbackKey({ mediaType: "series", tvdbId: detail.tvdbId, seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber })));
    if (!next) return null;
    const title: ActionTitle = { tvdbId: detail.tvdbId, mediaType: "series", name: detail.name, year: detail.year, releaseDate: detail.releaseDate, imdbId: detail.imdbId, imageUrl: detail.imageUrl, isAnime: detail.genres.some((genre) => genre.toLowerCase() === "anime") };
    const target: EpisodeActionTarget = { kind: "episode", seasonNumber: next.seasonNumber, episodeNumber: next.episodeNumber, absoluteNumber: next.absoluteNumber, episodeTvdbId: next.tvdbId, episodeName: next.name, releaseDate: next.aired };
    return { id: `next:${detail.tvdbId}:${next.tvdbId}`, tvdbId: detail.tvdbId, mediaType: "series", name: detail.name, imageUrl: detail.imageUrl, year: detail.year, label: "Watch next episode", detail: `S${next.seasonNumber} E${next.episodeNumber} · ${next.name}`, progress: null, positionSeconds: null, title, target };
  }));
  return items.filter((item): item is ContinueItem => Boolean(item));
}


export function watchlistCatalogItem(item: WatchlistItem): CatalogItem[] { if (item.mediaType !== "movie" && item.mediaType !== "series") return []; return [{ tvdbId: Number(item.mediaId), mediaType: item.mediaType, name: item.title, slug: null, imageUrl: item.imageUrl, year: item.year, releaseDate: typeof item.metadata.releaseDate === "string" ? item.metadata.releaseDate : null, overview: typeof item.metadata.overview === "string" ? item.metadata.overview : null, score: 0 }]; }
function progressPercent(item: PlaybackHistoryItem) { return item.durationSeconds ? Math.max(1, Math.min(99, Math.round(item.positionSeconds / item.durationSeconds * 100))) : 0; }
async function fetchLocalEpisodeKeys(tvdbId: number) { try { const response = await fetch(`/api/v1/library/status?tvdbId=${tvdbId}&mediaType=series`, { cache: "no-store" }); if (!response.ok) return new Set<string>(); const payload = await response.json() as { entries?: Array<{ seasonNumber: number | null; episodeNumber: number | null; state: string }> }; return new Set((payload.entries ?? []).filter((entry) => entry.state === "stored" && entry.seasonNumber !== null && entry.episodeNumber !== null).map((entry) => `${entry.seasonNumber}:${entry.episodeNumber}`)); } catch { return new Set<string>(); } }
