import { getNoviUser } from "@/modules/accounts/supabase-server";
import { isAdmin } from "@/modules/accounts/roles";
import { CollectionStorageError } from "@/modules/my-content/collections";
import { parseVideoName, supabaseVideoStore, videoKey, VideoNameInputError } from "@/modules/my-content/videos";
import { json, problemFor } from "@/modules/http/problem";

const problem = problemFor("My Content video error");
const MAX_BODY = 2000;

/** Renames a video everywhere in Novi; `{ name: null }` goes back to the file's name. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to manage My Content.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can rename My Content videos.");
  const key = videoKey(decodeURIComponent((await context.params).id));
  if (!key) return problem(404, "video_not_found", "That video is not in My Content.");
  const body = await request.text().catch(() => "");
  if (body.length > MAX_BODY) return problem(413, "body_too_large", "Send a shorter name.");
  let input: unknown = null;
  try { input = JSON.parse(body); } catch { return problem(400, "invalid_video_name", "Send the new name as JSON."); }
  try {
    const name = parseVideoName(input);
    await supabaseVideoStore.rename(key, name);
    return json({ id: `web:${key}`, name });
  } catch (error) {
    if (error instanceof VideoNameInputError) return problem(400, error.code, error.message);
    if (error instanceof CollectionStorageError) return problem(503, error.code, error.missingTable ? "Renaming needs the database update. Ask the owner to run the My Content video names migration." : "Renaming is temporarily unavailable. Try again shortly.");
    throw error;
  }
}
