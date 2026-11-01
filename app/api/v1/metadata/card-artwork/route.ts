import { getNoviUser } from "@/modules/accounts/supabase-server";
import { TvdbClient } from "@/modules/tvdb/client";

export async function GET(request: Request) {
  if (!await getNoviUser()) return Response.json({ detail: "Sign in to browse artwork." }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const mediaType = params.get("mediaType");
  const raw = params.get("tvdbId") || "";
  const id = Number(raw);
  if ((mediaType !== "movie" && mediaType !== "series") || !/^\d{1,15}$/.test(raw) || !Number.isSafeInteger(id) || id < 1) {
    return Response.json({ detail: "A valid movie or series ID is required." }, { status: 400 });
  }
  try {
    return Response.json({ artwork: await new TvdbClient().getCardArtwork(mediaType, id) }, { headers: { "cache-control": "private, max-age=3600" } });
  } catch {
    return Response.json({ detail: "Artwork is temporarily unavailable." }, { status: 502, headers: { "cache-control": "no-store" } });
  }
}
