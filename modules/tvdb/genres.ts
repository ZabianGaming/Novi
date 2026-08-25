export interface CatalogGenre { slug: string; name: string; tvdbId: number; worldwide: boolean }

/** The TheTVDB genres worth surfacing as browsable categories, in the order they are offered. */
export const CATALOG_GENRES: readonly CatalogGenre[] = [
  { slug: "action", name: "Action", tvdbId: 19, worldwide: false },
  { slug: "adventure", name: "Adventure", tvdbId: 18, worldwide: false },
  { slug: "comedy", name: "Comedy", tvdbId: 15, worldwide: false },
  { slug: "drama", name: "Drama", tvdbId: 12, worldwide: false },
  { slug: "anime", name: "Anime", tvdbId: 27, worldwide: true },
  { slug: "science-fiction", name: "Science Fiction", tvdbId: 2, worldwide: false },
  { slug: "fantasy", name: "Fantasy", tvdbId: 10, worldwide: false },
  { slug: "horror", name: "Horror", tvdbId: 6, worldwide: false },
  { slug: "thriller", name: "Thriller", tvdbId: 24, worldwide: false },
  { slug: "mystery", name: "Mystery", tvdbId: 31, worldwide: false },
  { slug: "crime", name: "Crime", tvdbId: 14, worldwide: false },
  { slug: "romance", name: "Romance", tvdbId: 28, worldwide: false },
  { slug: "family", name: "Family", tvdbId: 11, worldwide: false },
  { slug: "animation", name: "Animation", tvdbId: 17, worldwide: false },
  { slug: "documentary", name: "Documentary", tvdbId: 13, worldwide: false },
  { slug: "history", name: "History", tvdbId: 33, worldwide: false },
  { slug: "war", name: "War", tvdbId: 34, worldwide: false },
  { slug: "western", name: "Western", tvdbId: 26, worldwide: false },
];

export function findGenre(slug: string | null | undefined): CatalogGenre | null {
  const wanted = (slug ?? "").trim().toLowerCase();
  return wanted ? CATALOG_GENRES.find((genre) => genre.slug === wanted) ?? null : null;
}

/** Maps a genre as the provider spells it on a title back to a browsable category. */
export function findGenreByName(name: string | null | undefined): CatalogGenre | null {
  const wanted = (name ?? "").trim().toLowerCase();
  return wanted ? CATALOG_GENRES.find((genre) => genre.name.toLowerCase() === wanted) ?? null : null;
}

/** The provider path for one page of a category, most popular first. */
export function genreFilterPath(genre: CatalogGenre, mediaType: "series" | "movie", page = 0) {
  const collection = mediaType === "series" ? "series" : "movies";
  const country = genre.worldwide ? "" : "country=usa&";
  return `${collection}/filter?${country}lang=eng&genre=${genre.tvdbId}&sort=score&sortType=desc&page=${Math.max(0, Math.trunc(page))}`;
}
