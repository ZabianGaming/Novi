import { clientFor, PersonalDataError } from "../accounts/personal-data-cloud";
import { getSupabaseAuthConfiguration } from "../accounts/supabase-config";
import { getRuntimeBindings } from "../runtime";
import { ensureNoviSchema } from "../persistence";
import { normalizeContinueDismissals } from "./continue-dismissals";

const metadataKey = "novi_continue_dismissals";
async function account(userId: string) {
  const client = await clientFor(userId);
  const result = await client.auth.getUser();
  if (result.error || result.data.user?.id !== userId) throw new PersonalDataError(503, "Continue Watching preferences could not be loaded.");
  return { client, user: result.data.user };
}
async function localDatabase() {
  const database = getRuntimeBindings().DB;
  if (!database) throw new PersonalDataError(503, "Continue Watching preferences are unavailable.");
  await ensureNoviSchema(database); return database;
}
export async function readContinueDismissals(userId: string) {
  if (!getSupabaseAuthConfiguration().testMode) return normalizeContinueDismissals((await account(userId)).user.user_metadata?.[metadataKey]);
  const row = await (await localDatabase()).prepare("SELECT value FROM server_settings WHERE key=?").bind(`${metadataKey}:${userId}`).first<{ value: string }>();
  return normalizeContinueDismissals(row ? JSON.parse(row.value) : null);
}
export async function dismissContinueTitle(userId: string, key: string) {
  const stamp = new Date().toISOString();
  if (!getSupabaseAuthConfiguration().testMode) {
    const { client, user } = await account(userId);
    const dismissals = normalizeContinueDismissals({ ...normalizeContinueDismissals(user.user_metadata?.[metadataKey]), [key]: stamp });
    const result = await client.auth.updateUser({ data: { [metadataKey]: dismissals } });
    if (result.error) throw new PersonalDataError(503, "Continue Watching preferences could not be saved. Try again.");
    return dismissals;
  }
  const dismissals = normalizeContinueDismissals({ ...await readContinueDismissals(userId), [key]: stamp });
  await (await localDatabase()).prepare("INSERT INTO server_settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(`${metadataKey}:${userId}`, JSON.stringify(dismissals), stamp).run();
  return dismissals;
}
