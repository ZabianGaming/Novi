import { getNoviUser } from "@/modules/accounts/supabase-server";
import { isAdmin } from "@/modules/accounts/roles";
import { changeCollectionItems, parseItemChanges, CollectionInputError, CollectionConflictError, CollectionStorageError } from "@/modules/my-content/collections";
import { json, problemFor } from "@/modules/http/problem";

const problem = problemFor("My Content collection error");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Adds videos to the end of a collection and/or removes others; `{ add: ["web:12:0"], remove: [] }`. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to manage My Content.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can manage My Content collections.");
  const { id } = await context.params;
  if (!UUID.test(id)) return problem(404, "collection_not_found", "That collection no longer exists.");
  try {
    const { add, remove } = parseItemChanges(await request.json().catch(() => null));
    const collection = await changeCollectionItems(id, add, remove);
    return collection ? json({ collection }) : problem(404, "collection_not_found", "That collection no longer exists.");
  } catch (error) {
    if (error instanceof CollectionInputError) return problem(400, error.code, error.message);
    if (error instanceof CollectionConflictError) return problem(409, error.code, error.message);
    if (error instanceof CollectionStorageError) return problem(503, error.code, error.missingTable ? "Collections need the database update. Ask the owner to run the My Content migration." : "Collections are temporarily unavailable. Try again shortly.");
    throw error;
  }
}
