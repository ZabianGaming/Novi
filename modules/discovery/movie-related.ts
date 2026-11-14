import type { CatalogItem, MovieCollectionReference, TitleDetail } from "../tvdb/client.ts";

export interface MovieRelatedRows { collectionName: string | null; collection: CatalogItem[]; collectionTotal: number; collectionNextOffset: number | null; recommendations: CatalogItem[]; recommendationSource: "tmdb" | "genres"; collectionUnavailable: boolean; recommendationsUnavailable: boolean; }
interface RelatedMovieProvider {
  movieCollections(id: number): Promise<MovieCollectionReference[]>;
  movieCollectionIds(id: number): Promise<number[]>;
  getTitle(type: "movie", id: number): Promise<TitleDetail>;
  browseGenres(slugs: string[], type: "movie", offset: number, limit: number): Promise<Array<CatalogItem & { genres?: string[] }>>;
}

// Verified official TheTVDB lists, not guesses based on title prefixes.
// Other official franchises work automatically through the title's list references.
export const MOVIE_FRANCHISES = [
  { name: "Middle-earth", ids: [90] },
  { name: "Fast & Furious", ids: [108] },
  { name: "James Bond", ids: [6003] },
  { name: "Star Wars", ids: [17, 14228] },
  { name: "Wizarding World", ids: [13] },
  { name: "Star Trek", ids: [23, 6755, 13528] },
  { name: "Ice Age", ids: [92] },
  { name: "Toy Story", ids: [31] },
  { name: "Jurassic Park", ids: [6008] },
  { name: "Mission: Impossible", ids: [6021] },
  { name: "John Wick", ids: [107] },
  { name: "Pirates of the Caribbean", ids: [7340] },
  { name: "Back to the Future", ids: [81] },
  { name: "Indiana Jones", ids: [40] },
  { name: "The Dark Knight", ids: [6022] },
  { name: "Alien", ids: [38] },
  { name: "Shrek", ids: [6014] },
  { name: "Avengers", ids: [6007] },
] as const;

/** Favor the genres that distinguish a film over broad action/drama categories. */
export function relatedGenreSlugs(slugs: string[]): string[] {
  const broad = ["drama", "action", "adventure", "comedy", "thriller"];
  return [...new Set(slugs)].sort((a, b) => Number(broad.includes(a)) - Number(broad.includes(b))).slice(0, 4);
}

export function rankRelatedGenres<T extends CatalogItem & { genres?: string[] }>(items: T[], title: TitleDetail): T[] {
  const wanted = new Set(title.genres.map((genre) => genre.toLowerCase()));
  const broad = new Set(["drama", "action", "adventure", "comedy", "thriller"]);
  const match = (item: T) => (item.genres ?? []).reduce((score, genre) => score + (wanted.has(genre.toLowerCase()) ? broad.has(genre.toLowerCase()) ? 1 : 4 : 0), 0);
  return [...items].sort((a, b) => match(b) - match(a) || b.score - a.score);
}

export function selectMovieCollection(references: MovieCollectionReference[]) {
  const official = references.filter((list) => list.isOfficial);
  const known = MOVIE_FRANCHISES.find((franchise) => official.some((list) => (franchise.ids as readonly number[]).includes(list.id)));
  if (known) return { name: known.name, ids: [...known.ids] as number[] };
  const chosen = official.find((list) => /franchise|trilogy|collection|film series/i.test(list.name)) ?? official[0];
  return chosen ? { name: chosen.name.replace(/\s+Franchise$/i, ""), ids: [chosen.id] } : null;
}

export function releaseOrder(items: CatalogItem[]): CatalogItem[] {
  return [...new Map(items.map((item) => [item.tvdbId, item])).values()].sort((a, b) =>
    (a.releaseDate || (a.year ? `${a.year}-12-31` : "9999")).localeCompare(b.releaseDate || (b.year ? `${b.year}-12-31` : "9999")) || a.name.localeCompare(b.name) || a.tvdbId - b.tvdbId);
}

export async function mapMovies<T, R>(items: T[], load: (item: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, async () => {
    while (cursor < items.length) { const index = cursor++; try { results[index] = { status: "fulfilled", value: await load(items[index]) }; } catch (reason) { results[index] = { status: "rejected", reason }; } }
  }));
  return results;
}

/**
 * Collection movies load this many at a time. Each costs two TVDB requests, and
 * a Workers request on the free plan may make only 50 external subrequests.
 */
export const COLLECTION_PAGE_SIZE = 16;
/** `part` splits the rows into separate requests so each has its own subrequest budget. */
export interface RelatedMovieOptions { part?: "collection" | "recommendations"; collectionOffset?: number }

export async function relatedMovies(title: TitleDetail, provider: RelatedMovieProvider, genreSlugs: string[], recommendations?: () => Promise<CatalogItem[]>, options: RelatedMovieOptions = {}): Promise<MovieRelatedRows> {
  const rows: MovieRelatedRows = { collectionName: null, collection: [], collectionTotal: 0, collectionNextOffset: null, recommendations: [], recommendationSource: "genres", collectionUnavailable: false, recommendationsUnavailable: false };
  const offset = Math.max(0, Math.floor(options.collectionOffset ?? 0));
  const loadCollection = options.part !== "recommendations";
  // Later collection pages never repeat the recommendations.
  const loadRecommendations = options.part !== "collection" && offset === 0;
  let collectionIds: number[] = [];
  const [collectionResult, recommendationResult] = await Promise.allSettled([
    (async () => {
      const chosen = selectMovieCollection(await provider.movieCollections(title.tvdbId));
      if (!chosen) return;
      rows.collectionName = chosen.name;
      const lists = await Promise.allSettled(chosen.ids.map((id) => provider.movieCollectionIds(id)));
      if (lists.some((result) => result.status === "rejected")) rows.collectionUnavailable = true;
      collectionIds = [...new Set(lists.flatMap((result) => result.status === "fulfilled" ? result.value : []))].filter((id) => id !== title.tvdbId);
      rows.collectionTotal = collectionIds.length;
      if (!loadCollection) return;
      const page = collectionIds.slice(offset, offset + COLLECTION_PAGE_SIZE);
      rows.collectionNextOffset = offset + COLLECTION_PAGE_SIZE < collectionIds.length ? offset + COLLECTION_PAGE_SIZE : null;
      const loaded = await mapMovies(page, (id) => provider.getTitle("movie", id));
      rows.collectionUnavailable ||= loaded.some((result) => result.status === "rejected");
      rows.collection = releaseOrder(loaded.flatMap((result) => result.status === "fulfilled" ? [result.value] : []));
    })(),
    (async () => {
      if (!loadRecommendations) return [];
      if (recommendations) { try { const items = await recommendations(); if (items.length) { rows.recommendationSource = "tmdb"; return items; } } catch { /* Keep discovery usable when TMDB is unavailable. */ } }
      return genreSlugs.length ? rankRelatedGenres(await provider.browseGenres(relatedGenreSlugs(genreSlugs), "movie", 0, 48), title) : [];
    })(),
  ]);
  if (collectionResult.status === "rejected") rows.collectionUnavailable = true;
  if (recommendationResult.status === "rejected") rows.recommendationsUnavailable = true;
  if (!loadCollection) { rows.collectionUnavailable = false; rows.collectionNextOffset = null; }
  // Exclude every collection member, including pages the viewer has not loaded.
  const excluded = new Set([title.tvdbId, ...collectionIds, ...rows.collection.map((item) => item.tvdbId)]);
  rows.recommendations = [...new Map((recommendationResult.status === "fulfilled" ? recommendationResult.value : []).filter((item) => !excluded.has(item.tvdbId)).map((item) => [item.tvdbId, item])).values()].slice(0, 18);
  return rows;
}
