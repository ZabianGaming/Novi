import { UnsupportedCloudFeatureError, unsupportedCloudResponse } from "@/modules/deployment/capabilities";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { parsePlaybackTarget } from "@/app/watch/playback-target";
import { resolveWatchPlayback, WebContentNotFoundError } from "@/modules/playback/watch-props";
import { NO_STORE } from "@/modules/http/problem";

export async function POST(request: Request) {
  const headers = NO_STORE;
  if (!await getNoviUser()) return Response.json({ detail: "Sign in to play this title." }, { status: 401, headers });
  let href: string;
  try { const input = await request.json() as { href?: unknown } | null; if (typeof input?.href !== "string" || input.href.length > 8000) throw new Error(); href = input.href; parsePlaybackTarget(href); }
  catch { return Response.json({ detail: "A valid Novi playback address is required." }, { status: 400, headers }); }
  try { return Response.json(await resolveWatchPlayback(href), { headers }); }
  catch (error) { if (error instanceof UnsupportedCloudFeatureError) return unsupportedCloudResponse(); if (error instanceof WebContentNotFoundError) return Response.json({ detail: error.message }, { status: 404, headers }); return Response.json({ detail: "Novi could not prepare this title. Try again." }, { status: 503, headers }); }
}
