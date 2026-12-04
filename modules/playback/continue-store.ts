import { clientFor, PersonalDataError } from "../accounts/personal-data-cloud";
import { normalizeContinueDismissals } from "./continue-dismissals";

const metadataKey = "novi_continue_dismissals";
async function account(userId: string) {
  const client = await clientFor(userId);
  const result = await client.auth.getUser();
  if (result.error || result.data.user?.id !== userId) throw new PersonalDataError(503, "Continue Watching preferences could not be loaded.");
  return { client, user: result.data.user };
}
export async function readContinueDismissals(userId: string) {
  return normalizeContinueDismissals((await account(userId)).user.user_metadata?.[metadataKey]);
}
export async function dismissContinueTitle(userId: string, key: string) {
  const stamp = new Date().toISOString();
  const { client, user } = await account(userId);
  const dismissals = normalizeContinueDismissals({ ...normalizeContinueDismissals(user.user_metadata?.[metadataKey]), [key]: stamp });
  const result = await client.auth.updateUser({ data: { [metadataKey]: dismissals } });
  if (result.error) throw new PersonalDataError(503, "Continue Watching preferences could not be saved. Try again.");
  return dismissals;
}
