import type { CatalogItem } from "../tvdb/client.ts";

const RECENCY_HALFLIFE_DAYS = 60;
const MIN_COMPLETION_WEIGHT = 0.15;
const SECONDARY_GENRE_DECAY = 0.35;
const FORMAT_BONUS = 0.12;
const ERA_BONUS = 0.1;
const ERA_HALFLIFE_YEARS = 12;
const POPULARITY_BONUS = 0.02;
const DEFAULT_LIMIT = 18;
const DAY_MS = 86400000;

export interface WatchedTitle { tvdbId: number; mediaType: "series" | "movie"; name: string; year?: string | null; completed?: boolean; positionSeconds?: number; durationSeconds?: number; watchedAt: string }
export interface GenreTaste { name: string; weight: number }
export interface TasteProfile { genres: GenreTaste[]; anchors: Map<string, string>; watched: Set<string>; preferredMediaType: "series" | "movie" | null; averageYear: number | null }
export interface CandidateTitle extends CatalogItem { genres: string[] }
export interface RecommendedTitle extends CatalogItem { reason: string; matchedGenres: string[]; affinity: number }

const titleKey = (item: Pick<WatchedTitle, "mediaType" | "tvdbId">) => `${item.mediaType}:${item.tvdbId}`;

/**
 * Turns watch history into weighted genre tastes. A title counts for more when it was watched
 * recently and actually finished, and a title's first listed genre counts for more than its last.
 */
export function tasteProfile(history: WatchedTitle[], genresByTitle: Map<string, string[]>, options: { now?: Date } = {}): TasteProfile {
  const now = options.now ?? new Date();
  const watched = new Set(history.map(titleKey));
  const weights = new Map<string, { name: string; weight: number }>();
  const anchors = new Map<string, { name: string; weight: number }>();
  const formats = { series: 0, movie: 0 };
  let yearWeight = 0;
  let yearTotal = 0;

  for (const key of watched) {
    const plays = history.filter((item) => titleKey(item) === key);
    const latest = plays.reduce((best, item) => Date.parse(item.watchedAt) > Date.parse(best.watchedAt) ? item : best, plays[0]);
    const weight = recency(latest.watchedAt, now) * completion(plays);
    formats[latest.mediaType] += weight;
    const year = Number(latest.year);
    if (Number.isFinite(year) && year > 1800) { yearTotal += year * weight; yearWeight += weight; }
    (genresByTitle.get(key) ?? []).forEach((genre, index) => {
      const share = weight / (1 + index * SECONDARY_GENRE_DECAY);
      const slug = genre.toLowerCase();
      const existing = weights.get(slug);
      weights.set(slug, { name: genre, weight: (existing?.weight ?? 0) + share });
      const anchor = anchors.get(slug);
      if (!anchor || share > anchor.weight) anchors.set(slug, { name: latest.name, weight: share });
    });
  }

  return {
    genres: [...weights.entries()].map(([slug, entry]) => ({ slug, ...entry })).sort((left, right) => right.weight - left.weight || left.slug.localeCompare(right.slug)).map(({ name, weight }) => ({ name, weight })),
    anchors: new Map([...anchors].map(([slug, anchor]) => [slug, anchor.name])),
    watched,
    preferredMediaType: !history.length || formats.series === formats.movie ? null : formats.series > formats.movie ? "series" : "movie",
    averageYear: yearWeight ? yearTotal / yearWeight : null,
  };
}

/** Scores candidates against a taste profile and explains each pick by the title that earned it. */
export function recommendTitles(candidates: CandidateTitle[], profile: TasteProfile, options: { limit?: number } = {}): RecommendedTitle[] {
  const limit = Math.max(0, options.limit ?? DEFAULT_LIMIT);
  if (!profile.genres.length || !limit) return [];
  const tastes = new Map(profile.genres.map((taste) => [taste.name.toLowerCase(), taste.weight]));
  const formatBonus = FORMAT_BONUS * profile.genres[0].weight;
  const seen = new Set<string>();
  const scored: Array<{ item: RecommendedTitle; total: number }> = [];

  for (const candidate of candidates) {
    const key = titleKey(candidate);
    if (seen.has(key) || profile.watched.has(key)) continue;
    seen.add(key);
    const matched = candidate.genres.filter((genre) => tastes.has(genre.toLowerCase())).sort((left, right) => tastes.get(right.toLowerCase())! - tastes.get(left.toLowerCase())!);
    const affinity = matched.reduce((sum, genre) => sum + tastes.get(genre.toLowerCase())!, 0);
    if (!affinity) continue;
    const anchor = profile.anchors.get(matched[0].toLowerCase());
    scored.push({
      item: { ...candidate, reason: anchor ? `Because you watched ${anchor}` : `More ${matched[0]}`, matchedGenres: matched, affinity: Math.round(affinity * 100) / 100 },
      total: affinity + (candidate.mediaType === profile.preferredMediaType ? formatBonus : 0) + era(candidate.year, profile.averageYear) + Math.min(POPULARITY_BONUS, Math.log10(Math.max(0, candidate.score) + 1) / 300),
    });
  }

  return scored.sort((left, right) => right.total - left.total).slice(0, limit).map((entry) => entry.item);
}

function recency(watchedAt: string, now: Date) { const days = Math.max(0, (now.getTime() - Date.parse(watchedAt)) / DAY_MS); return Number.isFinite(days) ? Math.exp(-days / RECENCY_HALFLIFE_DAYS) : MIN_COMPLETION_WEIGHT; }

function completion(plays: WatchedTitle[]) {
  if (plays.some((play) => play.completed)) return 1;
  const best = plays.reduce((most, play) => Math.max(most, play.durationSeconds ? (play.positionSeconds ?? 0) / play.durationSeconds : 0), 0);
  return Math.min(1, Math.max(MIN_COMPLETION_WEIGHT, best));
}

function era(year: string | null, averageYear: number | null) {
  const value = Number(year);
  if (averageYear === null || !Number.isFinite(value) || value <= 1800) return 0;
  return ERA_BONUS * Math.exp(-Math.abs(value - averageYear) / ERA_HALFLIFE_YEARS);
}
