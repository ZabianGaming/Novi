import { getTvdbConfiguration } from "./config.ts";
import { reportFailure } from "../observability/report-failure.ts";
import { cachedTvdbValue } from "./cache.ts";
import { CATALOG_GENRES, findGenre, genreFilterPath, type CatalogGenre } from "./genres.ts";
import { fallbackVariants, hyphenVariants, queryVariants } from "../discovery/search-query.ts";
import { correctedQueries, hasTitleMatch, rankResults } from "../discovery/search-rank.ts";
import { isUpcomingRelease } from "./release.ts";
import { selectBackdrop, selectCardArtwork, type TvdbArtwork, type TvdbArtworkType } from "./backdrop.ts";
import { searchPage, type SearchSort } from "../discovery/search-page.ts";

const API = "https://api4.thetvdb.com/v4";
const ART = "https://artworks.thetvdb.com";
const TOKEN_TTL = 28 * 24 * 60 * 60 * 1000;
const PROVIDER_PAGE_SIZE = 500;
const TRENDING_POOL_PER_SOURCE = 40;
const SEARCH_FETCH_LIMIT = 60;
const MAX_BROWSE_GENRES = 4;
const MAX_FALLBACK_QUERIES = 8;
interface ApiResponse<T> { status?: string; data?: T; }
export interface MovieCollectionReference { id: number; name: string; isOfficial: boolean; }
interface BaseRecord { id?: number; tvdb_id?: string; name?: string; name_translated?: string; slug?: string; image?: string; image_url?: string; thumbnail?: string; primary_image?: string; year?: string; firstAired?: string; first_air_time?: string; first_release?: string; firstRelease?: string; lastAired?: string; overview?: string; overview_translated?: string[]; score?: number; type?: string; country?: string; primary_language?: string; translations?: Record<string, string>; lists?: MovieCollectionReference[]; }
interface ExtendedRecord extends BaseRecord { runtime?: number; averageRuntime?: number; status?: { name?: string }; genres?: Array<{ name?: string }>; releases?: Array<{ date?: string; country?: string }>; remoteIds?: Array<{ id?: string; sourceName?: string; type?: number }>; episodes?: Array<{ id?: number; name?: string; overview?: string; number?: number; absoluteNumber?: number | null; seasonNumber?: number; image?: string; aired?: string; runtime?: number }>; }
interface TranslationRecord { name?: string; overview?: string; language?: string; aliases?: string[]; }
interface EpisodePage { episodes?: ExtendedRecord["episodes"]; }

export interface CatalogItem { tvdbId: number; mediaType: "series" | "movie"; name: string; slug: string | null; imageUrl: string | null; thumbnailUrl?: string | null; year: string | null; releaseDate: string | null; overview: string | null; score: number; searchSignals?: { status?: string | null; officialCollection?: boolean }; }
export interface EpisodeDetail { runtimeMinutes?: number | null; tvdbId: number; name: string; seasonNumber: number; episodeNumber: number; absoluteNumber: number | null; overview: string | null; imageUrl: string | null; aired: string | null; }
export interface TitleDetail extends CatalogItem { tmdbId: number | null; imdbId: string | null; runtime: number | null; status: string | null; genres: string[]; seasons: Array<{ seasonNumber: number; episodes: EpisodeDetail[] }>; }
/** `trendingPool` is the unranked candidate set; callers rank it with the discovery heat score. */
export interface DiscoverCatalog { trendingPool: CatalogItem[]; newReleases: CatalogItem[]; upcoming: CatalogItem[]; }
export interface GenreCatalogItem extends CatalogItem { genres: string[]; }
interface SearchCandidate extends CatalogItem { needsEnglish: boolean; hasEnglishName: boolean; }

export class TvdbError extends Error { readonly status: number; readonly code: string; constructor(message: string, status: number, code: string) { super(message); this.name = "TvdbError"; this.status = status; this.code = code; } }
let tokenCache: { value: string; expiresAt: number; credentialScope: string } | null = null;

export class TvdbClient {
  private readonly fetcher: typeof fetch;
  constructor(fetcher: typeof fetch = fetch) { this.fetcher = fetcher; }

  async popularTitles(mediaType: CatalogItem["mediaType"], page: number): Promise<CatalogItem[]> {
    const records = await this.get<BaseRecord[]>(`${resourceFor(mediaType)}/filter?country=usa&lang=eng&sort=score&sortType=desc&page=${page}`);
    return normalizeMany(records, mediaType);
  }

  async recentSeriesTitles(page: number, year: string): Promise<CatalogItem[]> {
    try {
      return normalizeMany(await this.get<BaseRecord[]>(`series/filter?country=usa&lang=eng&sort=score&sortType=desc&page=${page}&year=${year}`), "series");
    } catch (error) {
      if (error instanceof TvdbError && error.status === 404) return [];
      throw error;
    }
  }

  async browseTvDiscoveryPage(rail: "movies" | "shows" | "releases", page: number, start: number) {
    const year = new Date().getUTCFullYear();
    const types: CatalogItem["mediaType"][] = rail === "releases" ? ["movie", "series"] : [rail === "movies" ? "movie" : "series"];
    const pools = await Promise.all(types.map(async type => {
      const recent = rail === "releases" ? `&year=${year}` : "";
      try {
        return normalizeMany(await this.get<BaseRecord[]>(`${resourceFor(type)}/filter?country=usa&lang=eng&sort=score&sortType=desc&page=${page}${recent}`), type);
      } catch (error) {
        if (error instanceof TvdbError && error.status === 404) return [];
        throw error;
      }
    }));
    const candidates = pools.length === 2 ? interleave(pools[0], pools[1]) : pools[0];
    const items = candidates.filter(item => item.imageUrl && !isUpcomingRelease(item) &&
      (rail !== "releases" || item.year === String(year) || item.releaseDate?.startsWith(`${year}-`)));
    const end = start + 12;
    const slice = items.slice(start, end);
    const pageItems = rail === "releases" ? (await Promise.all(slice.map(async item =>
      item.releaseDate || item.mediaType === "series" ? item : { ...item, releaseDate: await this.movieReleaseDate(item.tvdbId) },
    ))).filter(item => item.releaseDate?.startsWith(`${year}-`) && !isUpcomingRelease(item)) : slice;
    return { items: pageItems, nextCursor: end < items.length ? `${page}:${end}` : candidates.length && page < 11 ? `${page + 1}:0` : null };
  }

  async getBackdrop(mediaType: "movie" | "series", id: number) {
    const [artworks, types] = await this.artworkRecords(mediaType, id);
    const selected = selectBackdrop(artworks, types, mediaType);
    const imageUrl = selected?.image ? artwork(selected.image) : null;
    return imageUrl ? { imageUrl, width: selected!.width!, height: selected!.height! } : null;
  }

  async getCardArtwork(mediaType: "movie" | "series", id: number) {
    const [artworks, types] = await this.artworkRecords(mediaType, id);
    const selected = selectCardArtwork(artworks, types, mediaType);
    const imageUrl = selected.background?.image ? artwork(selected.background.image) : null;
    return imageUrl ? { imageUrl, thumbnailUrl: artwork(selected.background?.thumbnail), includesTitle: selected.includesTitle,
      logoUrl: selected.logo?.image ? artwork(selected.logo.image) : null,
      fallbackImageUrl: selected.fallback?.image ? artwork(selected.fallback.image) : null } : null;
  }

  private async artworkRecords(mediaType: CatalogItem["mediaType"], id: number): Promise<[TvdbArtwork[], TvdbArtworkType[]]> {
    const [record, types] = await Promise.all([
      this.get<{ artworks?: TvdbArtwork[] }>(`${resourceFor(mediaType)}/${id}/extended`),
      this.get<TvdbArtworkType[]>("artwork/types"),
    ]);
    return [record.artworks || [], types];
  }

  /**
   * Gathers the pool a trending chart is built from. Provider score alone only ever surfaces
   * all-time favourites, so this year and last year are mixed in before anything is ranked.
   */
  async discover(): Promise<DiscoverCatalog> {
    const year = new Date().getUTCFullYear();
    const [popularSeries, popularMovies, newSeries, newMovies, recentSeries, recentMovies] = await Promise.all([
      this.get<BaseRecord[]>("series/filter?country=usa&lang=eng&sort=score&sortType=desc"),
      this.get<BaseRecord[]>("movies/filter?country=usa&lang=eng&sort=score&sortType=desc"),
      this.records(`series/filter?country=usa&lang=eng&year=${year}&sort=score&sortType=desc`),
      this.records(`movies/filter?country=usa&lang=eng&year=${year}&sort=score&sortType=desc`),
      this.records(`series/filter?country=usa&lang=eng&year=${year - 1}&sort=score&sortType=desc`),
      this.records(`movies/filter?country=usa&lang=eng&year=${year - 1}&sort=score&sortType=desc`),
    ]);
    const illustrated = (records: BaseRecord[], mediaType: CatalogItem["mediaType"]) => normalizeMany(records, mediaType).filter((item) => item.imageUrl);
    const pool = [...new Map([
      ...illustrated(popularSeries, "series").slice(0, TRENDING_POOL_PER_SOURCE),
      ...illustrated(popularMovies, "movie").slice(0, TRENDING_POOL_PER_SOURCE),
      ...illustrated(newSeries, "series").slice(0, TRENDING_POOL_PER_SOURCE),
      ...illustrated(newMovies, "movie").slice(0, TRENDING_POOL_PER_SOURCE),
      ...illustrated(recentSeries, "series").slice(0, TRENDING_POOL_PER_SOURCE),
      ...illustrated(recentMovies, "movie").slice(0, TRENDING_POOL_PER_SOURCE),
    ].map((item) => [`${item.mediaType}:${item.tvdbId}`, item])).values()];
    const releaseCandidates = interleave(illustrated(newSeries, "series"), illustrated(newMovies, "movie")).filter((item) => item.year === String(year)).slice(0, 24);
    const dated = await Promise.all(releaseCandidates.map(async (item) => (item.releaseDate || item.mediaType === "series") ? item : { ...item, releaseDate: await this.movieReleaseDate(item.tvdbId) }));
    const upcoming = [...new Map([...pool, ...dated].filter(item => isUpcomingRelease(item)).map((item) => [`${item.mediaType}:${item.tvdbId}`, item])).values()].slice(0, 18);
    const upcomingKeys = new Set(upcoming.map((item) => `${item.mediaType}:${item.tvdbId}`));
    const trendingPool = pool.filter((item) => !upcomingKeys.has(`${item.mediaType}:${item.tvdbId}`));
    const newReleases = dated.filter((item) => !isUpcomingRelease(item)).slice(0, 18);
    return { trendingPool, newReleases, upcoming };
  }

  /** One page of the categories a viewer picked, annotated with which of them each title belongs to. */
  async browseGenres(slugs: string[], mediaType: "all" | "series" | "movie", offset = 0, limit = 36): Promise<GenreCatalogItem[]> {
    const start = Math.max(0, Math.trunc(offset));
    const { items } = await this.genrePool(slugs, mediaType, Math.floor(start / PROVIDER_PAGE_SIZE), path => this.records(path));
    const within = start % PROVIDER_PAGE_SIZE;
    return items.slice(within, within + Math.max(0, limit));
  }

  async browseTvGenrePage(slugs: string[], mediaType: "all" | "series" | "movie", page: number, start: number, limit: number) {
    const { items, hasRecords } = await this.genrePool(slugs, mediaType, page, async path => {
      try { return await this.get<BaseRecord[]>(path); }
      catch (error) {
        if (error instanceof TvdbError && error.status === 404) return [];
        throw error;
      }
    });
    const end = start + limit;
    const nextCursor = end < items.length ? `${page}:${end}` : hasRecords && page < 11 ? `${page + 1}:0` : null;
    return { items: items.slice(start, end), nextCursor };
  }

  private async genrePool(slugs: string[], mediaType: "all" | "series" | "movie", page: number, read: (path: string) => Promise<BaseRecord[]>) {
    const genres = slugs.map((slug) => findGenre(slug)).filter((genre): genre is CatalogGenre => Boolean(genre)).slice(0, MAX_BROWSE_GENRES);
    const mediaTypes: Array<CatalogItem["mediaType"]> = mediaType === "all" ? ["series", "movie"] : [mediaType];
    const pools = await Promise.all(genres.flatMap((genre) => mediaTypes.map(async (type) => ({ genre, type, records: await read(genreFilterPath(genre, type, page)) }))));
    const merged = new Map<string, GenreCatalogItem>();
    for (const { genre, type, records } of pools) {
      for (const item of normalizeMany(records, type)) {
        if (!item.imageUrl) continue;
        const key = `${item.mediaType}:${item.tvdbId}`;
        const existing = merged.get(key);
        if (existing) { if (!existing.genres.includes(genre.name)) existing.genres.push(genre.name); continue; }
        merged.set(key, { ...item, genres: [genre.name] });
      }
    }
    const items = [...merged.values()].sort((left, right) => right.genres.length - left.genres.length || right.score - left.score);
    return { items, hasRecords: pools.some(pool => pool.records.length > 0) };
  }

  listGenres() { return CATALOG_GENRES; }

  async movieCollections(id: number): Promise<MovieCollectionReference[]> {
    const record = await this.get<ExtendedRecord>(`movies/${id}/extended`);
    return (record.lists ?? []).filter((list) => Number.isSafeInteger(list.id) && list.id > 0);
  }

  async movieCollectionIds(id: number): Promise<number[]> {
    const list = await this.get<{ entities?: Array<{ movieId?: number | null }> }>(`lists/${id}/extended`);
    return [...new Set((list.entities ?? []).flatMap((entity) => entity.movieId && Number.isSafeInteger(entity.movieId) && entity.movieId > 0 ? [entity.movieId] : []))];
  }

  async movieByImdbId(id: string): Promise<CatalogItem | null> {
    if (!/^tt\d{7,10}$/.test(id)) return null;
    const records = await this.get<BaseRecord[]>(`search?${new URLSearchParams({ remote_id: id, type: "movie", language: "eng", limit: "5" })}`);
    // The search record already has what a card needs; only non-English films need a translation.
    const candidate = this.candidatesFromRecords(records).find((item) => item.mediaType === "movie");
    return candidate ? (await this.englishOnly([candidate]))[0] ?? null : null;
  }

  async searchCatalog(query: string, limit = 24): Promise<CatalogItem[]> {
    return this.englishOnly(await this.rawSearch(query, limit));
  }

  /**
   * Search that tolerates the way people actually type: accents, punctuation, run-together
   * words, and small typos. Variants are asked for in parallel, merged, then ranked as one list.
   */
  async findTitles(query: string, limit = 24, mediaType: "all" | CatalogItem["mediaType"] = "all"): Promise<CatalogItem[]> {
    return this.englishOnly((await this.searchCandidates(query, mediaType)).slice(0, limit), 2);
  }

  async findTitlesPage(query: string, mediaType: "all" | CatalogItem["mediaType"], sort: SearchSort, offset = 0) {
    // Reuse one ranked pool across pages and sort changes, including translation decisions.
    const items = await cachedTvdbValue(`search?catalogPool=v2&${new URLSearchParams({ query, type: mediaType })}`, async () =>
      this.englishOnly(await this.searchCandidates(query, mediaType), 2));
    return searchPage(items, sort, offset);
  }

  private async searchCandidates(query: string, mediaType: "all" | CatalogItem["mediaType"]): Promise<SearchCandidate[]> {
    const limit = 420;
    const [primary, ...plainAlternates] = queryVariants(query);
    if (!primary) return [];
    const alternates = [...new Set([...plainAlternates, ...(query.trim().length >= 8 ? hyphenVariants(query).slice(0, 1) : [])])].filter(value => value !== primary).slice(0, 3);
    const collections = new Map<number, string>();
    const pools = await Promise.all([this.rawSearch(primary, SEARCH_FETCH_LIMIT, true, collections), ...alternates.map((variant) => this.optionalSearch(variant, collections))]);
    const eligible = (items: SearchCandidate[]) => mediaType === "all" ? items : items.filter((item) => item.mediaType === mediaType);
    const tried = new Set([primary, ...alternates]);
    // Words no returned title contains are likely typos; also ask for the closest title words ("trators" → "traitors").
    const corrections = correctedQueries(query, pools.flat()).filter(value => !tried.has(value));
    corrections.forEach(value => tried.add(value));
    const corrected = corrections.length ? (await Promise.all(corrections.map((variant) => this.optionalSearch(variant, collections)))).flat() : [];
    let candidates = eligible([...pools.flat(), ...corrected]);
    let ranked = rankResults(query, candidates, { limit });
    if (!hasTitleMatch(query, ranked)) {
      const fallbacks = fallbackVariants(query).filter(value => !tried.has(value)).slice(0, MAX_FALLBACK_QUERIES);
      if (fallbacks.length) {
        candidates = [...candidates, ...eligible((await Promise.all(fallbacks.map((variant) => this.optionalSearch(variant)))).flat())];
        ranked = rankResults(query, candidates, { limit });
      }
    }
    candidates = rankResults(query, candidates, { limit: 420, floor: 0.5 });
    await this.enrichSearch(query, candidates, collections);
    ranked = rankResults(query, candidates, { limit, floor: 0.5 });
    return ranked;
  }

  private async enrichSearch(query: string, candidates: SearchCandidate[], collections: Map<number, string>) {
    // A list is only a discovery hint until its detail record confirms isOfficial.
    const seeds = [...collections].sort((a, b) => Number(/franchise|collection|film series/i.test(b[1])) - Number(/franchise|collection|film series/i.test(a[1])) || a[0] - b[0]).slice(0, 2);
    const officialIds = new Set<string>();
    await Promise.all(seeds.map(async ([id]) => {
      const list = await this.optional<{ isOfficial?: boolean; entities?: Array<{ movieId?: number; seriesId?: number }> }>(`lists/${id}/extended`).catch(() => null);
      if (list?.isOfficial !== true) return;
      for (const entry of (list.entities ?? []).slice(0, 120)) {
        if (Number.isSafeInteger(entry.movieId) && entry.movieId! > 0) officialIds.add(`movie:${entry.movieId}`);
        if (Number.isSafeInteger(entry.seriesId) && entry.seriesId! > 0) officialIds.add(`series:${entry.seriesId}`);
      }
    }));
    for (const item of candidates) if (officialIds.has(`${item.mediaType}:${item.tvdbId}`)) item.searchSignals = { officialCollection: true };
    const ordered = rankResults(query, candidates, { limit: candidates.length, floor: 0.5 });
    // Reserve room for exact/strong non-collection matches such as the original TV show.
    const selected = [...new Set([...ordered.filter(item => !item.searchSignals?.officialCollection).slice(0, 8), ...ordered.filter(item => item.searchSignals?.officialCollection).slice(0, 8)])];
    for (const item of ordered) { if (selected.length >= 16) break; if (!selected.includes(item)) selected.push(item); }
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(4, selected.length) }, async () => {
      while (cursor < selected.length) {
        const item = selected[cursor++];
        const detail = await this.optional<ExtendedRecord>(`${resourceFor(item.mediaType)}/${item.tvdbId}`).catch(() => null);
        if (!detail || detail.id !== item.tvdbId) continue;
        item.searchSignals = { ...item.searchSignals, status: detail.status?.name ?? null };
        if (Number.isFinite(detail.score)) item.score = detail.score!;
        item.releaseDate = recordDate(detail, item.mediaType) || item.releaseDate;
        item.year = detail.year || item.year;
        item.imageUrl ||= firstArtwork(detail.image, detail.image_url);
      }
    }));
  }

  private async rawSearch(query: string, limit: number, expand = false, collections?: Map<number, string>): Promise<SearchCandidate[]> {
    const pageSize = Math.min(SEARCH_FETCH_LIMIT, Math.max(1, limit));
    // English display names come from translations; language would restrict origin.
    const path = `search?${new URLSearchParams({ query, limit: String(pageSize) })}`;
    const first = await this.get<BaseRecord[]>(path);
    // Four primary pages maximum; alternate spellings never paginate.
    const records = [...first];
    if (expand && first.length >= pageSize) {
      const second = await this.records(`${path}&offset=${pageSize}`);
      records.push(...second);
      if (second.length >= pageSize) records.push(...(await Promise.all([2, 3].map(page => this.records(`${path}&offset=${page * pageSize}`)))).flat());
    }
    return this.candidatesFromRecords(records, collections);
  }

  private candidatesFromRecords(records: BaseRecord[], collections?: Map<number, string>): SearchCandidate[] {
    return records.flatMap((record): SearchCandidate[] => {
      if (record.type === "list") {
        const id = Number(record.tvdb_id ?? String(record.id ?? "").replace(/^list-/, ""));
        if (Number.isSafeInteger(id) && id > 0 && record.name) collections?.set(id, record.translations?.eng || record.name);
      }
      if (record.type !== "series" && record.type !== "movie") return [];
      const id = Number(record.tvdb_id ?? String(record.id ?? "").replace(/^(series|movie)-/, ""));
      const translated = record.translations?.eng || record.name_translated;
      const name = translated || record.name;
      if (!Number.isSafeInteger(id) || !name) return [];
      const nativeOverview = record.primary_language === "eng" || !record.primary_language ? record.overview || record.overview_translated?.[0] : null;
      return [{ tvdbId: id, mediaType: record.type, name, slug: record.slug || null, imageUrl: firstArtwork(record.thumbnail, record.primary_image, record.image, record.image_url), thumbnailUrl: artwork(record.thumbnail), year: record.year || null, releaseDate: recordDate(record, record.type), overview: nativeOverview || null, score: record.score || 0, needsEnglish: Boolean(record.primary_language && record.primary_language !== "eng"), hasEnglishName: Boolean(translated || !record.primary_language || record.primary_language === "eng") }];
    });
  }

  /** Titles are only translated once ranking has decided which ones a viewer will actually see. */
  private async englishOnly(candidates: SearchCandidate[], translationLimit = candidates.length): Promise<CatalogItem[]> {
    let translations = 0;
    const resolved = await Promise.all(candidates.map(async ({ needsEnglish, hasEnglishName, ...item }): Promise<CatalogItem | null> => {
      if (!needsEnglish) return item;
      if (translations++ >= translationLimit) return hasEnglishName ? item : null;
      const english = await this.optional<TranslationRecord>(`${item.mediaType === "series" ? "series" : "movies"}/${item.tvdbId}/translations/eng`);
      const name = english?.name || (hasEnglishName ? item.name : null);
      return name ? { ...item, name, overview: english?.overview || item.overview || null } : null;
    }));
    return resolved.filter((item): item is CatalogItem => Boolean(item));
  }

  private async optionalSearch(query: string, collections?: Map<number, string>): Promise<SearchCandidate[]> { try { return await this.rawSearch(query, SEARCH_FETCH_LIMIT, false, collections); } catch { return []; } }

  private async records(path: string): Promise<BaseRecord[]> { try { return await this.get<BaseRecord[]>(path); } catch { return []; } }

  async searchSeries(query: string, limit = 10) {
    return (await this.searchCatalog(query, limit)).filter((item) => item.mediaType === "series").map((item) => ({ tvdbId: String(item.tvdbId), name: item.name, year: item.year, country: null, overview: item.overview, slug: item.slug }));
  }

  async getSeriesImdbId(id: number): Promise<string | null> {
    const record = await this.get<ExtendedRecord>(`series/${id}/extended?meta=episodes&short=true`);
    return record.id === id ? this.imdbRemoteId(record) : null;
  }

  private imdbRemoteId(record: ExtendedRecord) {
    const imdb = record.remoteIds?.find(remote => remote.sourceName?.toLowerCase().includes("imdb") || remote.type === 2)?.id;
    return imdb && /^tt\d{7,10}$/.test(imdb) ? imdb : null;
  }

  /** The numeric ID behind a thetvdb.com/movies/<slug> or /series/<slug> address. */
  async titleIdBySlug(mediaType: "series" | "movie", slug: string): Promise<number> {
    const record = await this.get<BaseRecord>(`${resourceFor(mediaType)}/slug/${encodeURIComponent(slug)}`);
    if (!record.id) throw new TvdbError("Title not found.", 404, "tvdb_title_not_found");
    return record.id;
  }

  async getTitle(mediaType: "series" | "movie", id: number): Promise<TitleDetail> {
    const record = await this.get<ExtendedRecord>(`${mediaType === "series" ? "series" : "movies"}/${id}/extended${mediaType === "series" ? "?meta=episodes&short=true" : ""}`);
    if (!record.id || !record.name) throw new TvdbError("Title not found.", 404, "tvdb_title_not_found");
    const [englishTitle, englishEpisodePage] = await Promise.all([
      this.optional<TranslationRecord>(`${mediaType === "series" ? "series" : "movies"}/${id}/translations/eng`),
      mediaType === "series" ? this.optional<EpisodePage>(`series/${id}/episodes/default/eng?page=0`) : Promise.resolve(null),
    ]);
    const englishEpisodes = new Map((englishEpisodePage?.episodes ?? []).flatMap((episode) => episode.id ? [[episode.id, episode]] : []));
    const episodes: EpisodeDetail[] = mediaType === "series" ? (record.episodes ?? []).flatMap((episode): EpisodeDetail[] => {
      if (!episode.id || !Number.isInteger(episode.number) || !Number.isInteger(episode.seasonNumber)) return [];
      const english = englishEpisodes.get(episode.id);
      const absoluteNumber = Number.isInteger(episode.absoluteNumber) ? Number(episode.absoluteNumber) : Number.isInteger(english?.absoluteNumber) ? Number(english?.absoluteNumber) : null;
      return [{ runtimeMinutes: positiveMinutes(episode.runtime, english?.runtime, record.averageRuntime, record.runtime), tvdbId: episode.id, name: english?.name || `Episode ${episode.number}`, seasonNumber: episode.seasonNumber!, episodeNumber: episode.number!, absoluteNumber, overview: english?.overview || null, imageUrl: artwork(episode.image), aired: episode.aired || null }];
    }) : [];
    const seasonNumbers = [...new Set(episodes.map((episode) => episode.seasonNumber))].sort((a, b) => {
      if (a === 0) return 1;
      if (b === 0) return -1;
      return b - a;
    });
    const tmdb = record.remoteIds?.find((remote) => remote.sourceName === "TheMovieDB.com" || remote.type === 10)?.id;
    return { ...normalize(record, mediaType), releaseDate: recordDate(record, mediaType), name: englishTitle?.name || record.name, overview: englishTitle?.overview || (mediaType === "movie" && (!record.primary_language || record.primary_language === "eng") ? record.overview : null) || null, tmdbId: tmdb && Number.isSafeInteger(Number(tmdb)) ? Number(tmdb) : null, imdbId: this.imdbRemoteId(record), runtime: positiveMinutes(record.runtime, record.averageRuntime), status: record.status?.name || null, genres: (record.genres ?? []).flatMap((genre) => genre.name ? [genre.name] : []), seasons: seasonNumbers.map((seasonNumber) => ({ seasonNumber, episodes: episodes.filter((episode) => episode.seasonNumber === seasonNumber) })) };
  }

  /** The English translation (name and aliases); shares getTitle's cached request. */
  async englishTranslation(mediaType: "series" | "movie", id: number): Promise<{ name?: string; aliases?: string[] } | null> {
    const record = await this.optional<TranslationRecord>(`${mediaType === "series" ? "series" : "movies"}/${id}/translations/eng`);
    return record ? { name: record.name, aliases: Array.isArray(record.aliases) ? record.aliases.filter((alias): alias is string => typeof alias === "string") : [] } : null;
  }

  private async movieReleaseDate(id: number) { const record = await this.optional<ExtendedRecord>(`movies/${id}/extended`); return record ? recordDate(record, "movie") : null; }

  private async optional<T>(path: string): Promise<T | null> { try { return await this.get<T>(path); } catch (error) { if (error instanceof TvdbError && (error.status === 404 || error.status === 502)) return null; throw error; } }

  private async get<T>(path: string): Promise<T> {
    return cachedTvdbValue(path, async () => {
      const token = await this.token();
      let response: Response;
      try { response = await this.fetcher(`${API}/${path}`, { headers: { authorization: `Bearer ${token}`, accept: "application/json" }, signal: AbortSignal.timeout(15_000) }); }
      catch {
        await reportFailure({ code: "tvdb.unreachable", category: "tvdb", severity: "warning", message: "TheTVDB could not be reached.", subject: path.split("?")[0] });
        throw new TvdbError("TheTVDB is currently unavailable.", 502, "tvdb_unavailable");
      }
      if (!response.ok && response.status !== 404) {
        await reportFailure(response.status === 401
          ? { code: "tvdb.auth_rejected", category: "tvdb", severity: "error", message: "TheTVDB rejected Novi's sign-in token." }
          : { code: response.status === 429 ? "tvdb.rate_limited" : "tvdb.unavailable", category: "tvdb", severity: "warning",
            message: response.status === 429 ? "TheTVDB rate-limited Novi." : "TheTVDB returned an error.", subject: path.split("?")[0], detail: { status: response.status } });
      }
      if (!response.ok) { if (response.status === 401) tokenCache = null; throw new TvdbError(response.status === 404 ? "Title not found." : "TheTVDB is currently unavailable.", response.status === 404 ? 404 : response.status === 429 ? 429 : 502, response.status === 404 ? "tvdb_title_not_found" : "tvdb_request_failed"); }
      const payload = await response.json() as ApiResponse<T>;
      if (payload.data === undefined) throw new TvdbError("TheTVDB returned an invalid response.", 502, "tvdb_invalid_response");
      return payload.data;
    });
  }

  private async token() {
    const config = getTvdbConfiguration();
    if (!config.apiKey) throw new TvdbError("TheTVDB is not configured.", 503, "tvdb_not_configured");
    const credentialScope = `${config.apiKey}:${config.subscriberPin || ""}`;
    if (tokenCache && tokenCache.expiresAt > Date.now() && tokenCache.credentialScope === credentialScope) return tokenCache.value;
    const response = await this.fetcher(`${API}/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ apikey: config.apiKey, ...(config.subscriberPin ? { pin: config.subscriberPin } : {}) }), signal: AbortSignal.timeout(12_000) });
    const payload = await response.json() as ApiResponse<{ token?: string }>;
    if (!response.ok || !payload.data?.token) {
      await reportFailure({ code: "tvdb.auth_rejected", category: "tvdb", severity: "error", message: "TheTVDB rejected the configured credentials.", detail: { status: response.status } });
      throw new TvdbError("TheTVDB rejected the configured credentials.", 502, "tvdb_auth_failed");
    }
    tokenCache = { value: payload.data.token, expiresAt: Date.now() + TOKEN_TTL, credentialScope };
    return tokenCache.value;
  }
}

function normalizeMany(records: BaseRecord[], mediaType: CatalogItem["mediaType"]) { return records.flatMap((record): CatalogItem[] => record.id && record.name ? [normalize(record, mediaType)] : []); }
function normalize(record: BaseRecord, mediaType: CatalogItem["mediaType"]): CatalogItem { return { tvdbId: record.id!, mediaType, name: record.name!, slug: record.slug || null, imageUrl: firstArtwork(record.image, record.image_url, record.primary_image, record.thumbnail), thumbnailUrl: artwork(record.thumbnail), year: record.year || record.firstAired?.slice(0, 4) || null, releaseDate: recordDate(record, mediaType), overview: record.overview || null, score: record.score || 0 }; }
function recordDate(record: BaseRecord & { releases?: Array<{ date?: string }> }, mediaType: CatalogItem["mediaType"]) { const values = mediaType === "series" ? [record.firstAired, record.first_air_time] : [record.first_release, record.firstRelease, ...(record.releases ?? []).map((release) => release.date)]; return values.filter((value): value is string => Boolean(value && /^\d{4}-\d{2}-\d{2}/.test(value))).map((value) => value.slice(0, 10)).sort()[0] ?? null; }
const resourceFor = (mediaType: CatalogItem["mediaType"]) => mediaType === "movie" ? "movies" : "series";
function firstArtwork(...values: Array<string | undefined>) { for (const value of values) { const image = artwork(value); if (image) return image; } return null; }
function artwork(value?: string) { if (!value || /\/images\/missing\//i.test(value)) return null; if (value.startsWith("https://")) return value; if (value.includes(":")) return null; return `${ART}/${value.replace(/^\/+/, "")}`; }
function interleave<T>(left: T[], right: T[]) { const result: T[] = []; const length = Math.max(left.length, right.length); for (let index = 0; index < length; index += 1) { if (left[index]) result.push(left[index]); if (right[index]) result.push(right[index]); } return result; }

/** TheTVDB reports 0 when a runtime is unknown (common for new and upcoming
 * movies); treat it, and any other non-positive value, as unknown. */
export function positiveMinutes(...values: Array<number | null | undefined>): number | null {
  return values.find((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0) ?? null;
}
