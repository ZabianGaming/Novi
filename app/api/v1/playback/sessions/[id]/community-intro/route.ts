import { getNoviUser } from "@/modules/accounts/supabase-server";
import { json, problemFor } from "@/modules/http/problem";
import { D1PlaybackSessionRepository } from "@/modules/playback/session-repository";
import { fingerprintedIntro } from "@/modules/playback/fingerprinted-intro";
import { readPreparedEpisodeIntro, savePreparedEpisodeIntro } from "@/modules/playback/prepared-episode-intro";
import { readSeriesIntroDefault, seriesIntroForRuntime } from "@/modules/playback/series-intro-default";
import { theIntroDbEpisode } from "@/modules/playback/theintrodb";
import { INTRODB_APP_PROVIDER, lookupIntroDbApp } from "@/modules/playback/introdb-app";
import { reportFailure } from "@/modules/observability/report-failure";
import { currentRequestLifetime } from "@/modules/observability/request-lifetime";
import { getRuntimeBindings } from "@/modules/runtime";
import { TvdbClient } from "@/modules/tvdb/client";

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
    const account = session.plan?.sourcePreparation?.accountScope;
    const [verified, seriesDefault, prepared] = await Promise.all([
      fingerprintedIntro(session, durationMs),
      readSeriesIntroDefault(episode.series),
      readPreparedEpisodeIntro(session.itemId, session.sourceId, account, durationMs),
    ]);
    const stored = verified ?? seriesIntroForRuntime(seriesDefault, durationMs) ?? prepared?.intro;
    if (stored) return json({ status: "matched", intro: stored });
    const imdbId = await new TvdbClient().getSeriesImdbId(episode.series);
    if (!imdbId) return json({ status: "no-data" });
    const community = await lookupIntroDbApp({ ...episode, imdbId }, durationMs);
    if (community.status === "matched") {
      const saving = savePreparedEpisodeIntro(session.itemId, session.sourceId, account, community.reference);
      try { currentRequestLifetime()?.waitUntil(saving); } catch { /* The fresh marker can still be returned. */ }
    }
    if (community.status === "unavailable" && !community.fromCache && community.reason !== "cooldown") await reportFailure({
      code: community.httpStatus === 429 ? "introdb.rate_limited" : "introdb.lookup_unavailable",
      category: "playback", severity: "warning", subject: session.itemId, userId: user.id,
      message: "IntroDB.app lookup was unavailable.",
      detail: { reason: community.reason, httpStatus: community.httpStatus ?? null, durationMs, provider: INTRODB_APP_PROVIDER,
        retryAfterSeconds: community.retryAfterSeconds ?? null },
    });
    return json(community.status === "matched" ? { status: "matched", intro: community.intro } : { status: community.status });
  } catch {
    await reportFailure({ code: "introdb.session_lookup_failed", category: "playback", severity: "warning",
      message: "Novi could not read the session for Skip Intro.", userId: user.id });
    return json({ status: "unavailable" });
  }
}
