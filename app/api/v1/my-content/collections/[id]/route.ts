import { getNoviUser } from "@/modules/accounts/supabase-server";
import { isAdmin } from "@/modules/accounts/roles";
import { deleteCollection, parseCollectionInput, updateCollection, CollectionInputError, CollectionStorageError } from "@/modules/my-content/collections";
import { json, noContent, problemFor } from "@/modules/http/problem";

const problem = problemFor("My Content collection error");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Context = { params: Promise<{ id: string }> };

async function guarded(context: Context, run: (id: string) => Promise<Response>) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to manage My Content.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can manage My Content collections.");
  const { id } = await context.params;
  if (!UUID.test(id)) return notFound();
  try { return await run(id); }
  catch (error) {
    if (error instanceof CollectionInputError) return problem(400, error.code, error.message);
    if (error instanceof CollectionStorageError) return problem(503, error.code, error.missingTable ? "Collections need the database update. Ask the owner to run the My Content migration." : "Collections are temporarily unavailable. Try again shortly.");
    throw error;
  }
}
const notFound = () => problem(404, "collection_not_found", "That collection no longer exists.");

/** Rename, describe or replace the ordered items of a collection. */
export async function PATCH(request: Request, context: Context) {
  return guarded(context, async (id) => {
    const input = parseCollectionInput(await request.json().catch(() => null), true);
    const collection = await updateCollection(id, input);
    return collection ? json({ collection }) : notFound();
  });
}

export async function DELETE(_request: Request, context: Context) {
  return guarded(context, async (id) => (await deleteCollection(id)) ? noContent() : notFound());
}
