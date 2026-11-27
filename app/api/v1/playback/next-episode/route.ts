import { createSupabaseServerClient, getNoviUser } from "@/modules/accounts/supabase-server";
import { episodeSuccessor } from "@/modules/playback/episode-successor";
import { TvdbClient } from "@/modules/tvdb/client";
import { json, problemFor } from "@/modules/http/problem";

const problem = problemFor("Next episode error");

export async function GET(request: Request) {
  const client = await createSupabaseServerClient();
  if (!await getNoviUser(client)) return problem(401, "authentication_required", "Sign in to find the next episode.");
  const query = new URL(request.url).searchParams;
  const number = (name: string) => /^\d{1,12}$/.test(query.get(name) ?? "") ? Number(query.get(name)) : -1;
  const [series, season, episode] = [number("series"), number("season"), number("episode")];
  if (series <= 0 || season < 0 || episode < 0) return problem(400, "invalid_episode", "Choose a series episode.");
  try {
    const [title, auth] = await Promise.all([new TvdbClient().getTitle("series", series), client?.auth.getClaims()]);
    const episodes = [...title.seasons].sort((a, b) => (a.seasonNumber || Infinity) - (b.seasonNumber || Infinity))
      .flatMap(entry => [...entry.episodes].sort((a, b) => a.episodeNumber - b.episodeNumber));
    const next = episodeSuccessor(episodes, episodes.findIndex(entry => entry.seasonNumber === season && entry.episodeNumber === episode));
    const metadata = auth?.data?.claims?.user_metadata as { novi_episode_autoplay?: boolean } | undefined;
    return json({ next: next ? { kind: "episode", seasonNumber: next.seasonNumber, episodeNumber: next.episodeNumber,
      episodeTvdbId: next.tvdbId, episodeName: next.name, absoluteNumber: next.absoluteNumber, runtimeMinutes: next.runtimeMinutes } : null,
    autoplay: !auth?.error && metadata?.novi_episode_autoplay !== false });
  } catch { return problem(503, "next_episode_unavailable", "The next episode could not be checked."); }
}
