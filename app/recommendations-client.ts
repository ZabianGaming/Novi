import { findGenreByName } from "@/modules/tvdb/genres";
import { recommendTitles, tasteProfile, type CandidateTitle, type RecommendedTitle } from "@/modules/discovery/recommend";
import type { CatalogItem, TitleDetail } from "@/modules/tvdb/client";
import type { PlaybackHistoryItem } from "./playback-history";

const MAX_PROFILED_TITLES = 8;
const MAX_TASTE_GENRES = 3;
const CANDIDATE_LIMIT = 60;

export async function fetchTitleDetail(mediaType: CatalogItem["mediaType"], tvdbId: number): Promise<TitleDetail | null> {
  try {
    const response = await fetch(`/api/v1/metadata/tvdb/title?mediaType=${mediaType}&tvdbId=${tvdbId}`);
    if (!response.ok) return null;
    return (await response.json() as { data?: TitleDetail }).data ?? null;
  } catch { return null; }
}

/**
 * Builds this viewer's row from what they actually watched: the genres of their recent titles
 * become weighted tastes, those tastes choose the candidate pool, and each pick keeps its reason.
 */
export async function loadRecommendations(history: PlaybackHistoryItem[], mediaType: "all" | "series" | "movie", limit = 18): Promise<RecommendedTitle[]> {
  if (!history.length) return [];
  const recent = [...history].sort((left, right) => Date.parse(right.watchedAt) - Date.parse(left.watchedAt));
  const titles = [...new Map(recent.map((item) => [`${item.mediaType}:${item.tvdbId}`, item])).entries()].slice(0, MAX_PROFILED_TITLES);
  const genresByTitle = new Map<string, string[]>();
  await Promise.all(titles.map(async ([key, item]) => {
    const detail = await fetchTitleDetail(item.mediaType, item.tvdbId);
    if (detail?.genres.length) genresByTitle.set(key, detail.genres);
  }));

  const profile = tasteProfile(recent, genresByTitle);
  const slugs = profile.genres.map((taste) => findGenreByName(taste.name)?.slug).filter((slug): slug is string => Boolean(slug)).slice(0, MAX_TASTE_GENRES);
  if (!slugs.length) return [];

  try {
    const response = await fetch(`/api/v1/metadata/tvdb/browse?genre=${slugs.join(",")}&mediaType=${mediaType}&limit=${CANDIDATE_LIMIT}`);
    if (!response.ok) return [];
    const payload = await response.json() as { data?: CandidateTitle[] };
    return recommendTitles(payload.data ?? [], profile, { limit });
  } catch { return []; }
}
