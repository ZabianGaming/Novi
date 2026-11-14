import { findGenreByName } from "@/modules/tvdb/genres";
import type { TvdbClient } from "@/modules/tvdb/client";
import { relatedMovies, type RelatedMovieOptions } from "./movie-related";
import { TmdbRecommendations } from "./tmdb-recommendations";

/** Parse the optional `part` and `collectionOffset` query parameters; null when invalid. */
export function relatedMovieOptions(query: URLSearchParams): RelatedMovieOptions | null {
  const part = query.get("part");
  const offset = query.get("collectionOffset");
  if (part !== null && part !== "collection" && part !== "recommendations") return null;
  if (offset !== null && !/^d{1,4}$/.test(offset)) return null;
  return { ...(part ? { part } : {}), ...(offset ? { collectionOffset: Number(offset) } : {}) };
}

export async function loadRelatedMovies(tvdb: TvdbClient, id: number, options: RelatedMovieOptions = {}) {
  const title = await tvdb.getTitle("movie", id);
  const tmdb = new TmdbRecommendations();
  const slugs = title.genres.flatMap((name) => {
    const genre = findGenreByName(name);
    return genre ? [genre.slug] : [];
  });
  return relatedMovies(title, tvdb, slugs, tmdb.configured ? () => tmdb.movies(title, (imdb) => tvdb.movieByImdbId(imdb)) : undefined, options);
}
