import { getNoviUser } from "@/modules/accounts/supabase-server";
import { TvdbClient, TvdbError } from "@/modules/tvdb/client";
import { loadRelatedMovies } from "@/modules/discovery/load-related-movies";

export async function GET(request: Request) {
  if (!await getNoviUser()) return Response.json({ detail: "Sign in to browse movies." }, { status: 401 });
  const raw = new URL(request.url).searchParams.get("tvdbId") ?? "";
  const id = Number(raw);
  if (!/^\d{1,15}$/.test(raw) || !Number.isSafeInteger(id) || id < 1) return Response.json({ detail: "A valid movie ID is required." }, { status: 400 });
  try {
    const result = await loadRelatedMovies(new TvdbClient(), id);
    return Response.json(result, { headers: { "cache-control": "private, max-age=900" } });
  } catch (error) {
    return Response.json({ detail: "Related movies are temporarily unavailable." }, { status: error instanceof TvdbError && error.status === 404 ? 404 : 502, headers: { "cache-control": "no-store" } });
  }
}
