import { getNoviUser } from "@/modules/accounts/supabase-server";
import { listSavedMedia, SavedMediaError } from "@/modules/acquisition/saved-media-store";
import { parseMediaTarget } from "@/modules/acquisition/saved-media-types";
import { NO_STORE } from "@/modules/http/problem";

/** Viewers can choose household versions; magnets and credentials stay server-side. */
export async function GET(request: Request) {
  if (!await getNoviUser()) return Response.json({ detail: "Sign in to view saved versions." }, { status: 401, headers: NO_STORE });
  const params = new URL(request.url).searchParams;
  let target;
  try { target = parseMediaTarget({ mediaType: params.get("mediaType"), tvdbId: Number(params.get("tvdbId")),
    ...(params.has("season") ? { season: Number(params.get("season")), episode: Number(params.get("episode")) } : {}) }); }
  catch { return Response.json({ detail: "Choose a valid movie or episode." }, { status: 400, headers: NO_STORE }); }
  try { return Response.json(await listSavedMedia(target), { headers: NO_STORE }); }
  catch (error) { return Response.json({ detail: error instanceof SavedMediaError ? error.message : "Saved versions are unavailable." }, { status: 503, headers: NO_STORE }); }
}
