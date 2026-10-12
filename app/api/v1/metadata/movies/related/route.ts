import { getNoviUser } from "@/modules/accounts/supabase-server";
import { TvdbClient, TvdbError } from "@/modules/tvdb/client";
import { findGenreByName } from "@/modules/tvdb/genres";
import { relatedMovies } from "@/modules/discovery/movie-related";
import { TmdbRecommendations } from "@/modules/discovery/tmdb-recommendations";

export async function GET(request: Request) {
  if (!await getNoviUser()) return Response.json({ detail: "Sign in to browse movies." }, { status: 401 });
  const raw = new URL(request.url).searchParams.get("tvdbId") ?? "";
  const id = Number(raw);
  if (!/^\d{1,15}$/.test(raw) || !Number.isSafeInteger(id) || id < 1) return Response.json({ detail: "A valid movie ID is required." }, { status: 400 });
  try {
    const tvdb = new TvdbClient();
    const title = await tvdb.getTitle("movie", id);
    const tmdb = new TmdbRecommendations();
    const slugs = title.genres.flatMap((name) => { const genre = findGenreByName(name); return genre ? [genre.slug] : []; });
    const result = await relatedMovies(title, tvdb, slugs, tmdb.configured ? () => tmdb.movies(title, (imdb) => tvdb.movieByImdbId(imdb)) : undefined);
    return Response.json(result, { headers: { "cache-control": "private, max-age=900" } });
  } catch (error) {
    return Response.json({ detail: "Related movies are temporarily unavailable." }, { status: error instanceof TvdbError && error.status === 404 ? 404 : 502, headers: { "cache-control": "no-store" } });
  }
}
