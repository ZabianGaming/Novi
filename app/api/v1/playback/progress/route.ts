import { getNoviUser } from "@/modules/accounts/supabase-server";
import { ensureNoviSchema } from "@/modules/persistence";
import { getRuntimeBindings } from "@/modules/runtime";
import { PROGRESS_UPSERT_SQL, progressBindings, validProgress } from "@/modules/playback/progress-record";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { cloudListProgress, cloudSaveProgress } from "@/modules/accounts/personal-data-cloud";
import { personalDataProblem } from "@/modules/accounts/personal-data-error";

export async function GET(request: Request) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to load playback progress.");
  const expectedUserId = new URL(request.url).searchParams.get("expectedUserId");
  if (expectedUserId !== null && expectedUserId !== user.id) return problem(409, "progress_account_changed", "The account changed. Keep offline progress for its original account.");
  if (!getSupabaseAuthConfiguration().testMode) {
    try { return Response.json({ userId: user.id, items: await cloudListProgress(user.id) }, { headers: { "cache-control": "private, no-store" } }); }
    catch (error) { return personalDataProblem(error, "Playback progress error"); }
  }
  const database = getRuntimeBindings().DB;
  if (!database) return problem(503, "progress_storage_unavailable", "Playback progress storage is unavailable.");
  await ensureNoviSchema(database);
  const result = await database.prepare("SELECT progress_key AS key, tvdb_id AS tvdbId, media_type AS mediaType, name, year, imdb_id AS imdbId, season_number AS seasonNumber, episode_number AS episodeNumber, episode_tvdb_id AS episodeTvdbId, episode_name AS episodeName, image_url AS imageUrl, playback_href AS playbackHref, position_seconds AS positionSeconds, duration_seconds AS durationSeconds, completed, watched_at AS watchedAt FROM playback_progress WHERE user_id = ? ORDER BY watched_at DESC LIMIT 500").bind(user.id).all();
  return Response.json({ userId: user.id, items: result.results.map((item) => ({ ...item, accountId: user.id, completed: item.completed === 1 })) }, { headers: { "cache-control": "private, no-store" } });
}

export async function PUT(request: Request) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to save playback progress.");
  let value: unknown; try { value = await request.json(); } catch { return problem(400, "invalid_progress", "A JSON progress record is required."); }
  if (value && typeof value === "object" && "expectedUserId" in value && value.expectedUserId !== user.id) return problem(409, "progress_account_changed", "The account changed. Keep progress for its original account.");
  const item = validProgress(value);
  if (!item) return problem(400, "invalid_progress", "The playback progress record is invalid.");
  if (!getSupabaseAuthConfiguration().testMode) {
    try { await cloudSaveProgress(user.id, [item]); return Response.json({ state: "saved", key: item.key }, { headers: { "cache-control": "private, no-store" } }); }
    catch (error) { return personalDataProblem(error, "Playback progress error"); }
  }
  const database = getRuntimeBindings().DB;
  if (!database) return problem(503, "progress_storage_unavailable", "Playback progress storage is unavailable.");
  await ensureNoviSchema(database);
  await database.prepare(PROGRESS_UPSERT_SQL).bind(...progressBindings(user.id, item)).run();
  return Response.json({ state: "saved", key: item.key }, { headers: { "cache-control": "private, no-store" } });
}

export async function DELETE(request: Request) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to clear playback progress.");
  const expectedUserId = new URL(request.url).searchParams.get("expectedUserId");
  if (expectedUserId !== null && expectedUserId !== user.id) return problem(409, "progress_account_changed", "The account changed.");
  const key = new URL(request.url).searchParams.get("key") || ""; if (!/^(?:movie:\d+|series:\d+:s\d+:e\d+)$/.test(key)) return problem(400, "invalid_progress_key", "A valid progress key is required.");
  if (!getSupabaseAuthConfiguration().testMode) {
    try { await cloudSaveProgress(user.id, [], [key]); return new Response(null, { status: 204, headers: { "cache-control": "private, no-store" } }); }
    catch (error) { return personalDataProblem(error, "Playback progress error"); }
  }
  const database = getRuntimeBindings().DB; if (!database) return problem(503, "progress_storage_unavailable", "Playback progress storage is unavailable.");
  await ensureNoviSchema(database); await database.prepare("DELETE FROM playback_progress WHERE user_id = ? AND progress_key = ?").bind(user.id, key).run();
  return new Response(null, { status: 204, headers: { "cache-control": "private, no-store" } });
}

function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback progress error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
