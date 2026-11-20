import { getNoviUser } from "@/modules/accounts/supabase-server";
import { isAdmin } from "@/modules/accounts/roles";
import { itemRef, removeFromAllCollections, CollectionConflictError, CollectionStorageError } from "@/modules/my-content/collections";
import { json, problemFor } from "@/modules/http/problem";

const problem = problemFor("My Content collection error");

/** Takes a video (usually one no longer in AirLock) out of every collection. */
export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to manage My Content.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can manage My Content collections.");
  const ref = itemRef(decodeURIComponent((await context.params).id));
  if (!ref) return problem(404, "video_not_found", "That video is not in My Content.");
  try { return json({ collectionsChanged: await removeFromAllCollections(ref) }); }
  catch (error) {
    if (error instanceof CollectionConflictError) return problem(409, error.code, error.message);
    if (error instanceof CollectionStorageError) return problem(503, error.code, error.missingTable ? "Collections need the database update. Ask the owner to run the My Content migration." : "Collections are temporarily unavailable. Try again shortly.");
    throw error;
  }
}
