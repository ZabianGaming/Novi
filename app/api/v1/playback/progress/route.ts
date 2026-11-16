import { listPlaybackProgress } from "@/modules/playback/progress-store";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { ensureNoviSchema } from "@/modules/persistence";
import { getRuntimeBindings } from "@/modules/runtime";
import { PROGRESS_KEY, PROGRESS_UPSERT_SQL, progressBindings, validProgress } from "@/modules/playback/progress-record";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { cloudSaveProgress } from "@/modules/accounts/personal-data-cloud";
import { personalDataProblem } from "@/modules/accounts/personal-data-error";
import { trackablePlayback } from "@/modules/playback/progress-policy";
import { readResumeFences } from "@/modules/playback/resume-policy";
import { problemFor, readJson, json, noContent } from "@/modules/http/problem";
import { reportFailure } from "@/modules/observability/report-failure";
const problem = problemFor("Playback progress error");

export async function GET(request: Request) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to load playback progress.");
  const expectedUserId = new URL(request.url).searchParams.get("expectedUserId");
  if (expectedUserId !== null && expectedUserId !== user.id) return problem(409, "progress_account_changed", "The account changed. Keep offline progress for its original account.");
  try { const items=await listPlaybackProgress(user.id);const resumeStates=getSupabaseAuthConfiguration().testMode?undefined:await readResumeFences(user.id);return json({userId:user.id,items,resumeStates}); }
  catch(error) { return personalDataProblem(error,"Playback progress error"); }
}

export async function PUT(request: Request) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to save playback progress.");
  const value = await readJson(request, () => problem(400, "invalid_progress", "A JSON progress record is required.")); if (value instanceof Response) return value;
  if (value && typeof value === "object" && "expectedUserId" in value && value.expectedUserId !== user.id) return problem(409, "progress_account_changed", "The account changed. Keep progress for its original account.");
  const item = validProgress(value);
  if (!item) {
    const key = value && typeof value === "object" && typeof (value as { key?: unknown }).key === "string" ? (value as { key: string }).key.slice(0, 100) : null;
    await reportFailure({ code: "progress.rejected", category: "progress", severity: "warning", message: "A watch-progress save was invalid and was not kept.", subject: key, userId: user.id });
    return problem(400, "invalid_progress", "The playback progress record is invalid.");
  }
  if (!trackablePlayback(item)) return json({ state: "ignored", key: item.key });
  if (!getSupabaseAuthConfiguration().testMode) {
    try { await cloudSaveProgress(user.id, [item]); return json({ state: "saved", key: item.key,resumeStates:await readResumeFences(user.id) }); }
    catch (error) {
      await reportFailure({ code: "progress.save_failed", category: "progress", severity: "error", message: "Novi could not save watch progress.", subject: item.key, userId: user.id });
      return personalDataProblem(error, "Playback progress error");
    }
  }
  const database = getRuntimeBindings().DB;
  if (!database) return problem(503, "progress_storage_unavailable", "Playback progress storage is unavailable.");
  await ensureNoviSchema(database);
  await database.prepare(PROGRESS_UPSERT_SQL).bind(...progressBindings(user.id, item)).run();
  return json({ state: "saved", key: item.key });
}

export async function DELETE(request: Request) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to clear playback progress.");
  const expectedUserId = new URL(request.url).searchParams.get("expectedUserId");
  if (expectedUserId !== null && expectedUserId !== user.id) return problem(409, "progress_account_changed", "The account changed.");
  const key = new URL(request.url).searchParams.get("key") || ""; if (!PROGRESS_KEY.test(key)) return problem(400, "invalid_progress_key", "A valid progress key is required.");
  if (!getSupabaseAuthConfiguration().testMode) {
    try { await cloudSaveProgress(user.id, [], [key]); return noContent(); }
    catch (error) { return personalDataProblem(error, "Playback progress error"); }
  }
  const database = getRuntimeBindings().DB; if (!database) return problem(503, "progress_storage_unavailable", "Playback progress storage is unavailable.");
  await ensureNoviSchema(database); await database.prepare("DELETE FROM playback_progress WHERE user_id = ? AND progress_key = ?").bind(user.id, key).run();
  return noContent();
}

