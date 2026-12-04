import { PlaybackStorageError } from "@/modules/playback/cloud-session-store";
import { serverStoreConfigured } from "@/modules/deployment/server-store";
import { createSupabaseServerClient, getNoviUser } from "@/modules/accounts/supabase-server";
import { D1PlaybackSessionRepository, InvalidSessionTransitionError } from "@/modules/playback/session-repository";
import { getRuntimeBindings } from "@/modules/runtime";
import { problemFor, json } from "@/modules/http/problem";
import { prepareAfterPlaybackStarts } from "@/modules/playback/next-episode-preparation";
import { readAccountStreamingProfile } from "@/modules/profiles/account-streaming-profile";
const problem = problemFor("Playback session error");

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const authClient = await createSupabaseServerClient();
  const user = await getNoviUser(authClient); if (!user) return problem(401, "authentication_required", "Sign in to update playback."); const database = getRuntimeBindings().DB; if (!serverStoreConfigured()) return problem(503, "playback_storage_unavailable", "Playback storage is unavailable.");
  try {
    const session = await new D1PlaybackSessionRepository(database).transition((await context.params).id, user.id, "playing");
    if (!session) return problem(404, "session_not_found", "That playback session was not found.");
    if (session.state === "playing") {
      // The Worker can finish preparation after this route returns. Reuse the
      // account client constructed while the request's cookies are accessible.
      prepareAfterPlaybackStarts(session, database, () => readAccountStreamingProfile(user.id, authClient));
    }
    return json({ session });
  }
  catch (error) { if (error instanceof PlaybackStorageError) return problem(503, error.code, "Playback storage is temporarily unavailable. Retry shortly."); return error instanceof InvalidSessionTransitionError ? problem(409, "invalid_session_transition", error.message) : problem(400, "invalid_session", "The playback session is invalid."); }
}
