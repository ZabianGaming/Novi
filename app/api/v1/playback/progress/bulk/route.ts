import { getNoviUser } from "@/modules/accounts/supabase-server";
import { ensureNoviSchema } from "@/modules/persistence";
import { getRuntimeBindings } from "@/modules/runtime";
import { PROGRESS_UPSERT_SQL, progressBindings, validProgress } from "@/modules/playback/progress-record";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { cloudSaveProgress } from "@/modules/accounts/personal-data-cloud";
import { personalDataProblem } from "@/modules/accounts/personal-data-error";
import { trackablePlayback } from "@/modules/playback/progress-policy";
import { readResumeFences } from "@/modules/playback/resume-policy";

const PROGRESS_KEY = /^(?:movie:\d+|series:\d+:s\d+:e\d+)$/;

export async function PUT(request: Request) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to save playback progress.");
  let value: unknown; try { value = await request.json(); } catch { return problem(400, "invalid_progress", "A JSON progress batch is required."); }
  const body = value && typeof value === "object" ? value as Record<string, unknown> : {};
  if (body.expectedUserId !== undefined && body.expectedUserId !== user.id) return problem(409, "progress_account_changed", "The account changed. Keep offline progress for its original account.");
  const rawItems = Array.isArray(body.items) ? body.items : [];
  const rawKeys = Array.isArray(body.removedKeys) ? body.removedKeys : [];
  if (rawItems.length + rawKeys.length > 500) return problem(413, "progress_batch_too_large", "A progress batch may cover at most 500 entries.");
  const validated = rawItems.map(validProgress).filter((item) => item !== null);
  const items = validated.filter(trackablePlayback);
  const removedKeys = rawKeys.filter((key): key is string => typeof key === "string" && PROGRESS_KEY.test(key));
  if (validated.length !== rawItems.length || removedKeys.length !== rawKeys.length) return problem(400, "invalid_progress", "The progress batch contains an invalid entry.");
  if (!items.length && !removedKeys.length) return Response.json({ saved: 0, removed: 0 }, { headers: { "cache-control": "private, no-store" } });
  if (!getSupabaseAuthConfiguration().testMode) {
    try { await cloudSaveProgress(user.id, items, removedKeys); return Response.json({ saved: items.length, removed: removedKeys.length,resumeStates:await readResumeFences(user.id) }, { headers: { "cache-control": "private, no-store" } }); }
    catch (error) { return personalDataProblem(error, "Playback progress error"); }
  }
  const database = getRuntimeBindings().DB; if (!database) return problem(503, "progress_storage_unavailable", "Playback progress storage is unavailable.");
  await ensureNoviSchema(database);
  await database.batch([
    ...items.map((item) => database.prepare(PROGRESS_UPSERT_SQL).bind(...progressBindings(user.id, item))),
    ...removedKeys.map((key) => database.prepare("DELETE FROM playback_progress WHERE user_id = ? AND progress_key = ?").bind(user.id, key)),
  ]);
  return Response.json({ saved: items.length, removed: removedKeys.length }, { headers: { "cache-control": "private, no-store" } });
}

function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback progress error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
