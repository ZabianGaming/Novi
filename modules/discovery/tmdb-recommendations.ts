import type { CatalogItem, TitleDetail } from "../tvdb/client.ts";
import { mapMovies } from "./movie-related.ts";

// Each suggestion costs one TMDB and one or two TVDB requests; keep the whole
// recommendations request inside the Workers free plan's 50 subrequests.
const TMDB_RECOMMENDATION_LIMIT = 12;

const cache = new Map<string, { expires: number; value: unknown }>();
const pending = new Map<string, Promise<unknown>>();

export class TmdbRecommendations {
  private readonly token: string | undefined;
  private readonly fetcher: typeof fetch;
  constructor(token = process.env.TMDB_READ_ACCESS_TOKEN?.trim(), fetcher: typeof fetch = fetch) { this.token = token; this.fetcher = fetcher; }
  get configured() { return Boolean(this.token); }

  private async get<T>(path: string): Promise<T> {
    // Cache values and pending requests are scoped to credentials, which never leave memory.
    const key = `${this.token}:${path}`;
    const hit = cache.get(key);
    if (hit && hit.expires > Date.now()) return hit.value as T;
    const active = pending.get(key); if (active) return active as Promise<T>;
    const request = (async () => {
      const response = await this.fetcher(`https://api.themoviedb.org/3/${path}`, { headers: { authorization: `Bearer ${this.token}`, accept: "application/json" }, signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error("Movie recommendations are temporarily unavailable.");
      const value = await response.json() as T;
      if (cache.size >= 200) cache.delete(cache.keys().next().value!);
      cache.set(key, { value, expires: Date.now() + 12 * 60 * 60 * 1000 });
      return value;
    })().finally(() => pending.delete(key));
    pending.set(key, request); return request;
  }

  async movies(title: TitleDetail, resolveImdb: (id: string) => Promise<CatalogItem | null>): Promise<CatalogItem[]> {
    if (!this.configured) return [];
    let id = title.tmdbId;
    if (!id && title.imdbId) {
      const found = await this.get<{ movie_results?: Array<{ id: number }> }>(`find/${encodeURIComponent(title.imdbId)}?external_source=imdb_id`);
      id = found.movie_results?.[0]?.id ?? null;
    }
    if (!id || !Number.isSafeInteger(id) || id < 1) return [];
    const data = await this.get<{ results?: Array<{ id: number; adult?: boolean }> }>(`movie/${id}/recommendations?language=en-US&page=1`);
    const resolved = await mapMovies((data.results ?? []).filter((item) => !item.adult && Number.isSafeInteger(item.id) && item.id > 0).slice(0, TMDB_RECOMMENDATION_LIMIT), async (movie) => {
      const external = await this.get<{ imdb_id?: string }>(`movie/${movie.id}/external_ids`);
      return external.imdb_id && /^tt\d{7,10}$/.test(external.imdb_id) ? resolveImdb(external.imdb_id) : null;
    });
    return resolved.flatMap((result) => result.status === "fulfilled" && result.value ? [result.value] : []);
  }
}
