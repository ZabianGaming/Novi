import { TvdbClient, TvdbError } from "@/modules/tvdb/client";
import { householdPlays } from "@/modules/discovery/household";
import { rankTrending } from "@/modules/discovery/trending";
import { getRuntimeBindings } from "@/modules/runtime";
import { problemFor } from "@/modules/http/problem";
const problem = problemFor("Catalog discovery error");

export async function GET() {
  try {
    const [catalog, plays] = await Promise.all([new TvdbClient().discover(), householdPlays(getRuntimeBindings().DB)]);
    const trending = rankTrending(catalog.trendingPool, { plays: plays.current, previousPlays: plays.previous });
    return Response.json({ trending, newReleases: catalog.newReleases, upcoming: catalog.upcoming }, { headers: { "cache-control": "private, max-age=900" } });
  } catch (error) {
    if (error instanceof TvdbError) return problem(error.status, error.code, error.message);
    return problem(502, "tvdb_unavailable", "TheTVDB is currently unavailable.");
  }
}
