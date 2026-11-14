import { TvdbClient, TvdbError } from "@/modules/tvdb/client";
import { problemFor } from "@/modules/http/problem";
const problem = problemFor("Metadata error");

export async function GET(request: Request) {
  const parameters = new URL(request.url).searchParams;
  const mediaType = parameters.get("mediaType");
  const tvdbId = Number(parameters.get("tvdbId"));
  if ((mediaType !== "series" && mediaType !== "movie") || !Number.isSafeInteger(tvdbId) || tvdbId < 1) return problem(400, "invalid_title_identity", "A valid TVDB title identity is required.");
  try {
    return Response.json({ data: await new TvdbClient().getTitle(mediaType, tvdbId) }, { headers: { "cache-control": "private, max-age=900" } });
  } catch (error) {
    if (error instanceof TvdbError) return problem(error.status, error.code, error.message);
    return problem(502, "tvdb_request_failed", "TheTVDB is currently unavailable.");
  }
}

