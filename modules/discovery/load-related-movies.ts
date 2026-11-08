import { findGenreByName } from "@/modules/tvdb/genres";
import type { TvdbClient } from "@/modules/tvdb/client";
import { relatedMovies } from "./movie-related";
import { TmdbRecommendations } from "./tmdb-recommendations";

export async function loadRelatedMovies(tvdb: TvdbClient, id: number) {
  const title = await tvdb.getTitle("movie", id);
  const tmdb = new TmdbRecommendations();
  const slugs = title.genres.flatMap((name) => {
    const genre = findGenreByName(name);
    return genre ? [genre.slug] : [];
  });
  return relatedMovies(title, tvdb, slugs, tmdb.configured ? () => tmdb.movies(title, (imdb) => tvdb.movieByImdbId(imdb)) : undefined);
}
