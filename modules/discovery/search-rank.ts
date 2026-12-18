import type { CatalogItem } from "../tvdb/client.ts";
import { normalizeQuery, squash } from "./search-query.ts";
import { isUpcomingRelease } from "../tvdb/release.ts";

const DEFAULT_LIMIT = 24;
const DEFAULT_FLOOR = 0.34;
const MAX_COMPARE = 200;
const MAX_CORRECTIONS = 2;
const LEADING_ARTICLES = new Set(["the", "a", "an"]);
// A near-miss on the whole string is weaker evidence once every query word is a real title word.
const LITERAL_QUERY_SIMILARITY_WEIGHT = 0.85;
// Novi browses the US catalog, so "The Office (PL)" follows the original and US editions unless it is far more prominent.
const FOREIGN_EDITION_PENALTY = 0.05;

interface RankOptions { limit?: number; floor?: number }

/** Character-level closeness of two already-squashed strings, 0 for unrelated and 1 for identical. */
export function similarity(left: string, right: string) {
  if (left === right) return 1;
  if (!left.length || !right.length) return 0;
  return 1 - distance(left.slice(0, MAX_COMPARE), right.slice(0, MAX_COMPARE)) / Math.max(left.length, right.length);
}

/**
 * How well a catalog title answers the query, ignoring punctuation, accents, and casing entirely.
 * `typos` holds the query words no candidate title contains (see `unrecognizedTerms`); when it is
 * known to be empty, the query is spelled correctly and whole-string near-misses count for less.
 */
export function relevance(query: string, item: Pick<CatalogItem, "name">, typos?: ReadonlySet<string>) {
  const wanted = squash(query);
  const found = squash(item.name);
  if (!wanted || !found) return 0;
  const share = wanted.length / found.length;
  const banded = found === wanted ? 1 : found.startsWith(wanted) ? 0.8 + 0.15 * share : found.includes(wanted) ? 0.6 + 0.15 * share : 0;
  const direct = Math.max(banded, termRelevance(query, item.name, typos));
  // Edit distance cannot beat this length bound. Most franchise prefix matches
  // already score higher, so avoid allocating a distance matrix for each one.
  const distanceCeiling = Math.min(wanted.length, found.length) / Math.max(wanted.length, found.length);
  if (wanted.length > MAX_COMPARE || found.length > MAX_COMPARE || direct >= distanceCeiling) return direct;
  const weight = typos && !typos.size ? LITERAL_QUERY_SIMILARITY_WEIGHT : 1;
  return Math.max(direct, similarity(wanted, found) * weight);
}

/** The words that identify a title: a leading article and a trailing "(US)" or "(2007)" tag only tell editions apart. */
export function titleCore(raw: string) {
  const untagged = raw.replace(/\s*\([^()]*\)\s*$/, "");
  const words = normalizeQuery(untagged || raw).split(" ").filter(Boolean);
  return words.length > 1 && LEADING_ARTICLES.has(words[0]) ? words.slice(1) : words;
}

/**
 * Query words that no candidate title contains, so they are probably typos ("trators").
 * The provider already returns near spellings, so its results act as the dictionary.
 */
export function unrecognizedTerms(query: string, items: Array<Pick<CatalogItem, "name">>): Set<string> {
  const vocabulary = new Set(items.flatMap((item) => [...termSet(normalizeQuery(item.name).split(" ").filter(Boolean))]));
  return new Set(normalizeQuery(query).split(" ").filter((term) => /^[a-z]{3,}$/.test(term) && !vocabulary.has(term) &&
    !vocabulary.has(`${term}s`) && !vocabulary.has(`${term}es`) && !(term.endsWith("s") && vocabulary.has(term.slice(0, -1)))));
}

/** Whether the title is the query once its typo words are corrected, such as "the ofice" for "The Office (US)". */
export function correctedMatch(query: string, item: Pick<CatalogItem, "name">, typos: ReadonlySet<string>) {
  if (!typos.size) return false;
  const wanted = titleCore(query);
  const found = titleCore(item.name);
  if (wanted.length !== found.length) return false;
  let corrected = false;
  for (let index = 0; index < wanted.length; index += 1) {
    if (wanted[index] === found[index]) continue;
    if (!typos.has(wanted[index]) || !withinTypo(wanted[index], found[index])) return false;
    corrected = true;
  }
  return corrected;
}

/**
 * Up to two respellings of the query, replacing typo words with the closest title words the provider
 * returned. Better-placed, more frequent words come first, so "trators" asks for "traitors".
 */
export function correctedQueries(query: string, items: Array<Pick<CatalogItem, "name">>, max = MAX_CORRECTIONS): string[] {
  const typos = unrecognizedTerms(query, items);
  if (!typos.size || max <= 0) return [];
  const support = new Map<string, number>();
  items.forEach((item, index) => {
    for (const word of new Set(normalizeQuery(item.name).split(" "))) if (/^[a-z]{3,}$/.test(word)) support.set(word, (support.get(word) ?? 0) + 1 / (index + 1));
  });
  const terms = normalizeQuery(query).split(" ").filter(Boolean);
  const options = new Map([...typos].map((typo) => [typo, [...support].filter(([word]) => withinTypo(typo, word))
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0])).map(([word]) => word)]));
  const best = terms.map((term) => options.get(term)?.[0] ?? term);
  const variants = [best.join(" ")];
  const ambiguous = terms.findIndex((term) => (options.get(term)?.length ?? 0) > 1);
  if (ambiguous >= 0) variants.push(best.map((word, index) => index === ambiguous ? options.get(terms[index])![1] : word).join(" "));
  const original = normalizeQuery(query);
  return [...new Set(variants)].filter((variant) => variant !== original).slice(0, max);
}

/** Whether some title is the query itself, ignoring editions or correcting typo words, so costlier spellings can be skipped. */
export function hasTitleMatch(query: string, items: Array<Pick<CatalogItem, "name">>) {
  const wanted = titleCore(query).join("");
  const typos = unrecognizedTerms(query, items);
  return Boolean(wanted) && items.some((item) => titleCore(item.name).join("") === wanted || correctedMatch(query, item, typos));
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
  const wantedCore = titleCore(query).join("");
  const typos = unrecognizedTerms(query, items);
  const best = new Map<string, { item: T; total: number; matched: number; exact: number; yearMatch: number }>();
  for (const item of items) {
    if (isUpcomingRelease(item) || /^(announced|upcoming|in production|pre-production|post-production|planned|rumored)$/i.test(item.searchSignals?.status || "")) continue;
    // "The Traitors" and "The Office (US)" are the title a viewer typed, as are corrected typos;
    // among such titles, provider prominence decides which edition comes first.
    const exact = Number(squash(item.name) === wanted || titleCore(item.name).join("") === wantedCore || correctedMatch(query, item, typos));
    const matched = exact ? 1 : relevance(query, item, typos);
    if (matched < floor) continue;
    const yearMatch = Number(Boolean(year && item.year === year));
    const total = matched + popularity(item.score) + (item.searchSignals?.officialCollection ? 0.35 : 0) - (exact && foreignEdition(item.name) ? FOREIGN_EDITION_PENALTY : 0);
    const key = `${item.mediaType}:${item.tvdbId}`;
    const existing = best.get(key);
    if (!existing || exact > existing.exact || (exact === existing.exact && (yearMatch > existing.yearMatch || (yearMatch === existing.yearMatch && total > existing.total)))) best.set(key, { item, total, matched, exact, yearMatch });
  }
  return [...best.values()].sort((left, right) => right.exact - left.exact || right.yearMatch - left.yearMatch || right.total - left.total || right.matched - left.matched || left.item.name.localeCompare(right.item.name) || left.item.mediaType.localeCompare(right.item.mediaType) || left.item.tvdbId - right.item.tvdbId).slice(0, Math.max(0, limit)).map((entry) => entry.item);
}

/** Bounded provider prominence, not a quality rating; never overrides exact-title intent. */
function popularity(score: number) { return Number.isFinite(score) ? Math.min(0.35, Math.log10(Math.max(0, score) + 1) / 20) : 0; }

/** Rewards complete term coverage even when punctuation, joined compounds, word order, or typo words differ. */
function termRelevance(query: string, title: string, typos?: ReadonlySet<string>) {
  const wanted = normalizeQuery(query).split(" ").filter(Boolean);
  const found = normalizeQuery(title).split(" ").filter(Boolean);
  if (!wanted.length || !found.length) return 0;
  const foundTerms = termSet(found);
  const wantedTerms = termSet(wanted);
  // A correctly spelled word ("tractors") only stretches to its own stem, never to a neighbour ("traitors").
  const fuzzy = (term: string, candidate: string) => candidate.length >= 3 && (typos?.has(term) ? withinTypo(term, candidate) || similarity(term, candidate) >= 0.84
    : similarity(term, candidate) >= 0.84 && (!typos || candidate.startsWith(term) || term.startsWith(candidate)));
  const covered = wanted.filter((term) => foundTerms.has(term) || [...foundTerms].some((candidate) => fuzzy(term, candidate))).length;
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

/** A regional edition tag such as "(PL)" or "(AU)"; "(US)" and "(UK)" are the editions Novi's viewers usually mean. */
function foreignEdition(name: string) {
  const tag = /\(([a-z]{2})\)\s*$/i.exec(name)?.[1]?.toUpperCase();
  return Boolean(tag && tag !== "US" && tag !== "UK");
}

/** Typo budget by word length: one slip in a short word, two in a long one; a swap counts once. */
function withinTypo(typed: string, word: string) {
  const allowance = typed.length >= 8 ? 2 : 1;
  return Math.abs(typed.length - word.length) <= allowance && transposedDistance(typed, word) <= allowance;
}

/** Edit distance where swapping two neighbouring letters ("thornes" for "thrones") is one edit. */
function transposedDistance(left: string, right: string) {
  const rows = Array.from({ length: left.length + 1 }, (unused, row) => Array.from({ length: right.length + 1 }, (alsoUnused, column) => row === 0 ? column : column === 0 ? row : 0));
  for (let row = 1; row <= left.length; row += 1) {
    for (let column = 1; column <= right.length; column += 1) {
      const cost = left[row - 1] === right[column - 1] ? 0 : 1;
      rows[row][column] = Math.min(rows[row - 1][column] + 1, rows[row][column - 1] + 1, rows[row - 1][column - 1] + cost);
      if (row > 1 && column > 1 && left[row - 1] === right[column - 2] && left[row - 2] === right[column - 1]) rows[row][column] = Math.min(rows[row][column], rows[row - 2][column - 2] + 1);
    }
  }
  return rows[left.length][right.length];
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
