import { getNoviUser } from "@/modules/accounts/supabase-server";
import { json, problemFor } from "@/modules/http/problem";
import { D1PlaybackSessionRepository } from "@/modules/playback/session-repository";
import { fingerprintedIntro } from "@/modules/playback/fingerprinted-intro";
import { lookupTheIntroDb, theIntroDbEpisode } from "@/modules/playback/theintrodb";
import { getRuntimeBindings } from "@/modules/runtime";

const problem = problemFor("Community intro lookup");

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to look up an intro marker.");
  const { id } = await context.params;
  const duration = new URL(request.url).searchParams.get("durationMs") ?? "";
  const durationMs = /^\d{5,8}$/.test(duration) ? Number(duration) : 0;
  if (!/^session_[a-f0-9]{32}$/.test(id) || durationMs < 10_000 || durationMs > 21_600_000) return problem(400, "invalid_marker_lookup", "A playback session and full episode duration are required.");
  try {
    const session = await new D1PlaybackSessionRepository(getRuntimeBindings().DB).get(id, user.id);
    if (!session || !["opening", "ready", "playing", "paused"].includes(session.state)) return problem(404, "session_not_found", "That playback session is unavailable.");
    const episode = theIntroDbEpisode(session.itemId);
    if (!episode) return json({ status: "no-data" });
    const community = await lookupTheIntroDb(episode, durationMs);
    if (community.status === "matched") return json(community);
    const intro = await fingerprintedIntro(session, durationMs) ??
      (community.status === "version-mismatch" ? community.approximateIntro : undefined);
    return json(intro ? { status: "matched", intro } : { status: community.status });
  } catch { return json({ status: "unavailable" }); }
}
