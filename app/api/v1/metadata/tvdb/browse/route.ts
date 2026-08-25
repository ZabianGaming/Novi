import { TvdbClient, TvdbError } from "@/modules/tvdb/client";
import { CATALOG_GENRES, findGenre } from "@/modules/tvdb/genres";

const MAX_LIMIT = 60;
const DEFAULT_LIMIT = 36;

export async function GET(request: Request) {
  const parameters = new URL(request.url).searchParams;
  const slugs = [...new Set((parameters.get("genre") ?? "").split(",").map((slug) => slug.trim()).filter(Boolean))];
  const unknown = slugs.filter((slug) => !findGenre(slug));
  if (!slugs.length) return problem(400, "genre_required", "At least one category is required.");
  if (unknown.length) return problem(404, "genre_not_found", `Unknown category: ${unknown.join(", ")}.`);

  const requested = parameters.get("mediaType") ?? "all";
  const mediaType = requested === "series" || requested === "movie" ? requested : "all";
  const offset = Math.max(0, Math.trunc(Number(parameters.get("offset") ?? 0)) || 0);
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(Number(parameters.get("limit") ?? DEFAULT_LIMIT)) || DEFAULT_LIMIT));

  try {
    const data = await new TvdbClient().browseGenres(slugs, mediaType, offset, limit);
    return Response.json({ data, genres: CATALOG_GENRES, offset, limit, attribution: "Metadata provided by TheTVDB" }, { headers: { "cache-control": "private, max-age=900" } });
  } catch (error) {
    if (error instanceof TvdbError) return problem(error.status, error.code, error.message);
    return problem(502, "tvdb_unavailable", "TheTVDB is currently unavailable.");
  }
}

function problem(status: number, code: string, detail: string) {
  return Response.json({ type: `https://novi.local/problems/${code}`, title: "Catalog browse error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store" } });
}
