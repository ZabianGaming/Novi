import type { CatalogItem } from "../tvdb/client.ts";
import { normalizeQuery, squash } from "./search-query.ts";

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
  return Math.max(banded, termRelevance(query, item.name), similarity(wanted, found));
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
  const year = /(?:^|\s)((?:19|20)\d{2})(?:\s|$)/.exec(normalized)?.[1] ?? null;
  const query = year ? normalized.replace(year, " ").trim().replace(/\s+/g, " ") : normalized;
  if (!query) return [];

  const genericJoinedTerm = query.split(" ").length === 1 && query.length >= 5;
  const best = new Map<string, { item: T; total: number; matched: number; year: number }>();
  for (const item of items) {
    const matched = relevance(query, item);
    if (matched < floor) continue;
    const itemYear = numericYear(item.year);
    const total = matched + (year && item.year === year ? 0.25 : 0) + freshness(itemYear, genericJoinedTerm) + popularity(item.score);
    const key = `${item.mediaType}:${item.tvdbId}`;
    const existing = best.get(key);
    if (!existing || total > existing.total) best.set(key, { item, total, matched, year: itemYear });
  }
  return [...best.values()].sort((left, right) => right.total - left.total || right.matched - left.matched || right.year - left.year || right.item.score - left.item.score || left.item.name.localeCompare(right.item.name)).slice(0, Math.max(0, limit)).map((entry) => entry.item);
}

function popularity(score: number) { return Math.min(0.05, Math.log10(Math.max(0, score) + 1) / 150); }

/** A strong freshness signal is reserved for joined franchise-style terms such as `spiderman`. */
function freshness(year: number, strong: boolean) {
  if (!year) return 0;
  const current = new Date().getUTCFullYear();
  if (year > current) return Math.max(0, 0.06 - (year - current - 1) * 0.02);
  const age = current - year;
  return strong ? Math.max(0, 0.2 - age * 0.025) : Math.max(0, 0.04 - age * 0.005);
}

function numericYear(value: string | null) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1800 && parsed <= 2200 ? parsed : 0;
}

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
