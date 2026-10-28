import type { CatalogItem } from "../tvdb/client.ts";
import { normalizeQuery, squash } from "./search-query.ts";
import { isUpcomingRelease } from "../tvdb/release.ts";

const DEFAULT_LIMIT = 24;
const DEFAULT_FLOOR = 0.34;
const MAX_COMPARE = 200;

export interface RankOptions { limit?: number; floor?: number }

/** Character-level closeness of two already-squashed strings, 0 for unrelated and 1 for identical. */
export function similarity(left: string, right: string) {
  if (left === right) return 1;
  if (!left.length || !right.length) return 0;
  return 1 - distance(left.slice(0, MAX_COMPARE), right.slice(0, MAX_COMPARE)) / Math.max(left.length, right.length);
}

/** How well a catalog title answers the query, ignoring punctuation, accents, and casing entirely. */
export function relevance(query: string, item: Pick<CatalogItem, "name">) {
  const wanted = squash(query);
  const found = squash(item.name);
  if (!wanted || !found) return 0;
  const share = wanted.length / found.length;
  const banded = found === wanted ? 1 : found.startsWith(wanted) ? 0.8 + 0.15 * share : found.includes(wanted) ? 0.6 + 0.15 * share : 0;
  const direct = Math.max(banded, termRelevance(query, item.name));
  // Edit distance cannot beat this length bound. Most franchise prefix matches
  // already score higher, so avoid allocating a distance matrix for each one.
  const distanceCeiling = Math.min(wanted.length, found.length) / Math.max(wanted.length, found.length);
  return wanted.length <= MAX_COMPARE && found.length <= MAX_COMPARE && direct >= distanceCeiling ? direct : Math.max(direct, similarity(wanted, found));
}

/** Whether some title already matches the query exactly once punctuation and accents are ignored. */
export function hasExactMatch(query: string, items: Array<Pick<CatalogItem, "name">>) {
  const wanted = squash(query);
  return Boolean(wanted) && items.some((item) => squash(item.name) === wanted);
}

/** Merges provider results from every query variant into one relevance-ordered, deduplicated list. */
export function rankResults<T extends CatalogItem>(rawQuery: string, items: T[], options: RankOptions = {}): T[] {
  const limit = options.limit ?? DEFAULT_LIMIT;
  const floor = options.floor ?? DEFAULT_FLOOR;
  const normalized = normalizeQuery(rawQuery);
  // A number can be part of the title (Pokémon 2000), rather than an edition filter.
  const year = hasExactMatch(normalized, items) ? null : /(?:^|\s)((?:19|20)\d{2})(?:\s|$)/.exec(normalized)?.[1] ?? null;
  const query = year ? normalized.replace(year, " ").trim().replace(/\s+/g, " ") : normalized;
  if (!query) return [];

  const wanted = squash(query);
  const best = new Map<string, { item: T; total: number; matched: number; exact: number; yearMatch: number }>();
  for (const item of items) {
    if (isUpcomingRelease(item) || /^(announced|upcoming|in production|pre-production|post-production|planned|rumored)$/i.test(item.searchSignals?.status || "")) continue;
    const matched = relevance(query, item);
    if (matched < floor) continue;
    const exact = Number(squash(item.name) === wanted);
    const yearMatch = Number(Boolean(year && item.year === year));
    const total = matched + popularity(item.score) + (item.searchSignals?.officialCollection ? 0.35 : 0);
    const key = `${item.mediaType}:${item.tvdbId}`;
    const existing = best.get(key);
    if (!existing || exact > existing.exact || (exact === existing.exact && (yearMatch > existing.yearMatch || (yearMatch === existing.yearMatch && total > existing.total)))) best.set(key, { item, total, matched, exact, yearMatch });
  }
  return [...best.values()].sort((left, right) => right.exact - left.exact || right.yearMatch - left.yearMatch || right.total - left.total || right.matched - left.matched || left.item.name.localeCompare(right.item.name) || left.item.mediaType.localeCompare(right.item.mediaType) || left.item.tvdbId - right.item.tvdbId).slice(0, Math.max(0, limit)).map((entry) => entry.item);
}

/** Bounded provider prominence, not a quality rating; never overrides exact-title intent. */
function popularity(score: number) { return Number.isFinite(score) ? Math.min(0.35, Math.log10(Math.max(0, score) + 1) / 20) : 0; }

/** Rewards complete term coverage even when punctuation, joined compounds, or word order differ. */
function termRelevance(query: string, title: string) {
  const wanted = normalizeQuery(query).split(" ").filter(Boolean);
  const found = normalizeQuery(title).split(" ").filter(Boolean);
  if (!wanted.length || !found.length) return 0;
  const foundTerms = termSet(found);
  const wantedTerms = termSet(wanted);
  const covered = wanted.filter((term) => foundTerms.has(term) || [...foundTerms].some((candidate) => candidate.length >= 3 && similarity(term, candidate) >= 0.84)).length;
  const reverseCovered = found.filter((term) => wantedTerms.has(term)).length;
  const recall = covered / wanted.length;
  if (recall < .6) return 0;
  const precision = Math.min(1, Math.max(reverseCovered / found.length, squash(query).length / squash(title).length));
  const leading = squash(title).startsWith(squash(query)) ? .06 : 0;
  return .46 + .35 * recall + .1 * precision + leading;
}

function termSet(words: string[]) {
  const values = new Set(words);
  for (let index = 0; index < words.length - 1; index += 1) values.add(words[index] + words[index + 1]);
  return values;
}

function distance(left: string, right: string) {
  let previous = Array.from({ length: right.length + 1 }, (unused, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      current[column] = Math.min(previous[column] + 1, current[column - 1] + 1, previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[right.length];
}
