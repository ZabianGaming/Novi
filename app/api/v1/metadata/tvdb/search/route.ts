import { TvdbClient, TvdbError } from "@/modules/tvdb/client";
import type { SearchSort } from "@/modules/discovery/search-page";
import { problemFor } from "@/modules/http/problem";
const problem = problemFor("Metadata provider error");

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const query = params.get("query")?.trim() ?? "";
  const requestedType = params.get("type") ?? "all";
  const sort = params.get("sort") ?? "relevance";
  const rawOffset = params.get("offset") ?? "0";
  const offset = Number(rawOffset);
  if (query.length < 2 || query.length > 120) {
    return problem(400, "invalid_query", "Search queries must contain between 2 and 120 characters.");
  }
  if (!["relevance", "release-asc", "release-desc"].includes(sort) || !/^\d+$/.test(rawOffset) || !Number.isSafeInteger(offset) || offset > 420) {
    return problem(400, "invalid_search_page", "Choose a valid search order and an offset between 0 and 420.");
  }

  try {
    const mediaType = requestedType === "movie" || requestedType === "series" ? requestedType : "all";
    const page = await new TvdbClient().findTitlesPage(query, mediaType, sort as SearchSort, offset);
    return Response.json({ ...page, attribution: "Metadata provided by TheTVDB" }, {
      headers: { "cache-control": "private, max-age=300" },
    });
  } catch (error) {
    if (error instanceof TvdbError) return problem(error.status, error.code, error.message);
    return problem(502, "tvdb_unavailable", "TheTVDB is currently unavailable.");
  }
}

