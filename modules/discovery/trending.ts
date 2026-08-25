import type { CatalogItem } from "../tvdb/client.ts";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const RATING_WEIGHT = 50;
const RECENCY_WEIGHT = 30;
const HOUSEHOLD_WEIGHT = 20;
const HOUSEHOLD_SATURATION = 8;
const RECENCY_HALFLIFE_YEARS = 6;
const UNKNOWN_AGE_YEARS = 12;
const MAX_PROVIDER_SCORE_DIGITS = 7;
const WOBBLE = 3;
const DEFAULT_LIMIT = 18;

export type PlayCounts = Record<string, number>;
export interface HeatOptions { now?: Date; plays?: PlayCounts }
export interface TrendingOptions extends HeatOptions { previousPlays?: PlayCounts; limit?: number }
export interface TrendingItem extends CatalogItem { heat: number; rank: number; previousRank: number | null; movement: "new" | "up" | "down" | "steady"; delta: number }

/** How watch history names a title, so play counts line up with catalog entries. */
export function playKey(item: Pick<CatalogItem, "mediaType" | "tvdbId">) { return `${item.mediaType}:${item.tvdbId}`; }

/** The seven-day bucket a moment falls in; the chart is rebuilt once per bucket. */
export function weekIndex(date: Date) { return Math.floor(date.getTime() / WEEK_MS); }

/**
 * A 0-100 blend of how well a title is rated, how recent it is, and how much this household
 * played it lately. Provider rating alone would freeze the chart on all-time favourites.
 */
export function heatScore(item: Pick<CatalogItem, "mediaType" | "tvdbId" | "year" | "score">, options: HeatOptions = {}) {
  const now = options.now ?? new Date();
  const rating = Math.min(1, Math.log10(Math.max(0, item.score) + 1) / MAX_PROVIDER_SCORE_DIGITS);
  const year = Number(item.year);
  const age = Number.isFinite(year) && year > 1800 ? Math.max(0, now.getUTCFullYear() - year) : UNKNOWN_AGE_YEARS;
  const recency = Math.exp(-age / RECENCY_HALFLIFE_YEARS);
  const played = options.plays?.[playKey(item)] ?? 0;
  const household = Math.min(1, Math.max(0, played) / HOUSEHOLD_SATURATION);
  return RATING_WEIGHT * rating + RECENCY_WEIGHT * recency + HOUSEHOLD_WEIGHT * household;
}

/** Builds this week's chart and compares it with last week's so each title can show how it moved. */
export function rankTrending<T extends CatalogItem>(items: T[], options: TrendingOptions = {}): Array<T & TrendingItem> {
  const now = options.now ?? new Date();
  const limit = Math.max(0, options.limit ?? DEFAULT_LIMIT);
  const week = weekIndex(now);
  const unique = [...new Map(items.map((item) => [playKey(item), item])).values()];
  const current = order(unique, now, options.plays, week);
  const previous = order(unique, now, options.previousPlays, week - 1).slice(0, limit);
  const previousRanks = new Map(previous.map((entry, index) => [playKey(entry.item), index + 1]));

  return current.slice(0, limit).map((entry, index) => {
    const rank = index + 1;
    const previousRank = previousRanks.get(playKey(entry.item)) ?? null;
    const delta = previousRank === null ? 0 : previousRank - rank;
    return { ...entry.item, heat: Math.round(Math.min(100, Math.max(0, entry.charted)) * 10) / 10, rank, previousRank, movement: previousRank === null ? "new" : delta > 0 ? "up" : delta < 0 ? "down" : "steady", delta };
  });
}

function order<T extends CatalogItem>(items: T[], now: Date, plays: PlayCounts | undefined, week: number) {
  return items
    .map((item) => { const heat = heatScore(item, { now, plays }); return { item, heat, charted: heat + wobble(playKey(item), week) }; })
    .sort((left, right) => right.charted - left.charted || left.item.tvdbId - right.item.tvdbId);
}

/** A small, week-stable nudge so a chart of near-equal titles refreshes instead of sitting still. It is part of the charted heat, so a chart never reports a score that contradicts its own order. */
function wobble(key: string, week: number) { return (hash(`${key}:${week}`) % (WOBBLE * 200 + 1)) / 100 - WOBBLE; }

function hash(value: string) { let result = 2166136261; for (let index = 0; index < value.length; index += 1) { result ^= value.charCodeAt(index); result = Math.imul(result, 16777619); } return result >>> 0; }
