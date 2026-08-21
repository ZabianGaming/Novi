import { getTvdbConfiguration } from "./config";
import { cachedTvdbValue } from "./cache";

const API = "https://api4.thetvdb.com/v4";
const ART = "https://artworks.thetvdb.com";
const TOKEN_TTL = 28 * 24 * 60 * 60 * 1000;
interface ApiResponse<T> { status?: string; data?: T; }
interface BaseRecord { id?: number; tvdb_id?: string; name?: string; name_translated?: string; slug?: string; image?: string; thumbnail?: string; primary_image?: string; year?: string; firstAired?: string; lastAired?: string; overview?: string; overview_translated?: string[]; score?: number; type?: string; country?: string; primary_language?: string; translations?: Record<string, string>; }
interface ExtendedRecord extends BaseRecord { runtime?: number; averageRuntime?: number; status?: { name?: string }; genres?: Array<{ name?: string }>; remoteIds?: Array<{ id?: string; sourceName?: string; type?: number }>; episodes?: Array<{ id?: number; name?: string; overview?: string; number?: number; seasonNumber?: number; image?: string; aired?: string; runtime?: number }>; }
interface TranslationRecord { name?: string; overview?: string; language?: string; }
interface EpisodePage { episodes?: ExtendedRecord["episodes"]; }

export interface CatalogItem { tvdbId: number; mediaType: "series" | "movie"; name: string; slug: string | null; imageUrl: string | null; year: string | null; overview: string | null; score: number; }
export interface EpisodeDetail { tvdbId: number; name: string; seasonNumber: number; episodeNumber: number; overview: string | null; imageUrl: string | null; aired: string | null; }
export interface TitleDetail extends CatalogItem { tmdbId: number | null; imdbId: string | null; runtime: number | null; status: string | null; genres: string[]; seasons: Array<{ seasonNumber: number; episodes: EpisodeDetail[] }>; }
export interface DiscoverCatalog { trending: CatalogItem[]; newReleases: CatalogItem[]; }

export class TvdbError extends Error { constructor(message: string, readonly status: number, readonly code: string) { super(message); this.name = "TvdbError"; } }
let tokenCache: { value: string; expiresAt: number; credentialScope: string } | null = null;

export class TvdbClient {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  async discover(): Promise<DiscoverCatalog> {
    const year = String(new Date().getUTCFullYear());
    const [popularSeries, popularMovies, newSeries, newMovies] = await Promise.all([
      this.get<BaseRecord[]>("series/filter?country=usa&lang=eng&sort=score&sortType=desc"),
      this.get<BaseRecord[]>("movies/filter?country=usa&lang=eng&sort=score"),
      this.get<BaseRecord[]>(`series/filter?country=usa&lang=eng&year=${year}&sort=score&sortType=desc`),
      this.get<BaseRecord[]>(`movies/filter?country=usa&lang=eng&year=${year}&sort=score`),
    ]);
    const trending = interleave(normalizeMany(popularSeries, "series"), normalizeMany(popularMovies, "movie")).filter((item) => item.imageUrl).slice(0, 18);
    const newReleases = interleave(normalizeMany(newSeries, "series"), normalizeMany(newMovies, "movie")).filter((item) => item.imageUrl && item.year === year).slice(0, 18);
    return { trending, newReleases };
  }

  async searchCatalog(query: string, limit = 24): Promise<CatalogItem[]> {
    const records = await this.get<BaseRecord[]>(`search?${new URLSearchParams({ query, language: "eng", limit: String(Math.min(30, Math.max(1, limit))) })}`);
    const translated = await Promise.all(records.map(async (record) => {
      const id = Number(record.tvdb_id ?? String(record.id ?? "").replace(/^(series|movie)-/, ""));
      const isTitle = record.type === "series" || record.type === "movie";
      const needsEnglish = record.primary_language && record.primary_language !== "eng";
      const english = isTitle && Number.isSafeInteger(id) && needsEnglish ? await this.optional<TranslationRecord>(`${record.type === "series" ? "series" : "movies"}/${id}/translations/eng`) : null;
      return { record, english };
    }));
    return translated.flatMap(({ record, english }): CatalogItem[] => {
      if (record.type !== "series" && record.type !== "movie") return [];
      const id = Number(record.tvdb_id ?? String(record.id ?? "").replace(/^(series|movie)-/, ""));
      const englishName = english?.name || record.translations?.eng || record.name_translated || (record.primary_language === "eng" || !record.primary_language ? record.name : null);
      if (!Number.isSafeInteger(id) || !englishName) return [];
      const englishOverview = english?.overview || (record.primary_language === "eng" || !record.primary_language ? record.overview || record.overview_translated?.[0] : null);
      return [{ tvdbId: id, mediaType: record.type, name: englishName, slug: record.slug || null, imageUrl: artwork(record.thumbnail || record.primary_image || record.image), year: record.year || null, overview: englishOverview || null, score: record.score || 0 }];
    });
  }

  async searchSeries(query: string, limit = 10) {
    return (await this.searchCatalog(query, limit)).filter((item) => item.mediaType === "series").map((item) => ({ tvdbId: String(item.tvdbId), name: item.name, year: item.year, country: null, overview: item.overview, slug: item.slug }));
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
      return [{ tvdbId: episode.id, name: english?.name || `Episode ${episode.number}`, seasonNumber: episode.seasonNumber!, episodeNumber: episode.number!, overview: english?.overview || null, imageUrl: artwork(episode.image), aired: episode.aired || null }];
    }) : [];
    const seasonNumbers = [...new Set(episodes.map((episode) => episode.seasonNumber))].sort((a, b) => a - b);
    const tmdb = record.remoteIds?.find((remote) => remote.sourceName === "TheMovieDB.com" || remote.type === 10)?.id;
    const imdb = record.remoteIds?.find((remote) => remote.sourceName?.toLowerCase().includes("imdb") || remote.type === 2)?.id;
    return { ...normalize(record, mediaType), name: englishTitle?.name || record.name, overview: englishTitle?.overview || null, tmdbId: tmdb && Number.isSafeInteger(Number(tmdb)) ? Number(tmdb) : null, imdbId: imdb && /^tt\d{7,10}$/.test(imdb) ? imdb : null, runtime: record.runtime ?? record.averageRuntime ?? null, status: record.status?.name || null, genres: (record.genres ?? []).flatMap((genre) => genre.name ? [genre.name] : []), seasons: seasonNumbers.map((seasonNumber) => ({ seasonNumber, episodes: episodes.filter((episode) => episode.seasonNumber === seasonNumber) })) };
  }

  private async optional<T>(path: string): Promise<T | null> { try { return await this.get<T>(path); } catch (error) { if (error instanceof TvdbError && (error.status === 404 || error.status === 502)) return null; throw error; } }

  private async get<T>(path: string): Promise<T> {
    return cachedTvdbValue(path, async () => {
      const token = await this.token();
      let response: Response;
      try { response = await this.fetcher(`${API}/${path}`, { headers: { authorization: `Bearer ${token}`, accept: "application/json" }, signal: AbortSignal.timeout(15_000) }); }
      catch { throw new TvdbError("TheTVDB is currently unavailable.", 502, "tvdb_unavailable"); }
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
    if (!response.ok || !payload.data?.token) throw new TvdbError("TheTVDB rejected the configured credentials.", 502, "tvdb_auth_failed");
    tokenCache = { value: payload.data.token, expiresAt: Date.now() + TOKEN_TTL, credentialScope };
    return tokenCache.value;
  }
}

function normalizeMany(records: BaseRecord[], mediaType: CatalogItem["mediaType"]) { return records.flatMap((record): CatalogItem[] => record.id && record.name ? [normalize(record, mediaType)] : []); }
function normalize(record: BaseRecord, mediaType: CatalogItem["mediaType"]): CatalogItem { return { tvdbId: record.id!, mediaType, name: record.name!, slug: record.slug || null, imageUrl: artwork(record.image), year: record.year || record.firstAired?.slice(0, 4) || null, overview: record.overview || null, score: record.score || 0 }; }
function artwork(value?: string) { if (!value) return null; if (value.startsWith("https://")) return value; if (value.includes(":")) return null; return `${ART}/${value.replace(/^\/+/, "")}`; }
function interleave<T>(left: T[], right: T[]) { const result: T[] = []; const length = Math.max(left.length, right.length); for (let index = 0; index < length; index += 1) { if (left[index]) result.push(left[index]); if (right[index]) result.push(right[index]); } return result; }
