import { getNoviUser } from "@/modules/accounts/supabase-server";
import { json, problemFor } from "@/modules/http/problem";
import { D1PlaybackSessionRepository } from "@/modules/playback/session-repository";
import { fingerprintedIntro } from "@/modules/playback/fingerprinted-intro";
import { readPreparedEpisodeIntro } from "@/modules/playback/prepared-episode-intro";
import { lookupTheIntroDb, theIntroDbEpisode } from "@/modules/playback/theintrodb";
import { reportFailure } from "@/modules/observability/report-failure";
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
    const prepared = await readPreparedEpisodeIntro(session.itemId, session.sourceId, session.plan?.sourcePreparation?.accountScope, durationMs);
    if (prepared) {
      const intro = prepared.approximate ? await fingerprintedIntro(session, durationMs) ?? prepared.intro : prepared.intro;
      return json({ status: "matched", intro });
    }
    const community = await lookupTheIntroDb(episode, durationMs);
    if (community.status === "matched") return json({ status: "matched", intro: community.intro });
    const intro = await fingerprintedIntro(session, durationMs) ??
      (community.status === "version-mismatch" ? community.approximateIntro : undefined);
    if (!intro && community.status === "unavailable") await reportFailure({
      code: "introdb.lookup_unavailable", category: "playback", severity: "warning", subject: session.itemId, userId: user.id,
      message: "TheIntroDB lookup was unavailable.", detail: { reason: community.reason, httpStatus: community.httpStatus ?? null, durationMs },
    });
    return json(intro ? { status: "matched", intro } : { status: community.status });
  } catch {
    await reportFailure({ code: "introdb.session_lookup_failed", category: "playback", severity: "warning",
      message: "Novi could not read the session for Skip Intro.", userId: user.id });
    return json({ status: "unavailable" });
  }
}
