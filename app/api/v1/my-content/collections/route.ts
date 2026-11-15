import { getNoviUser } from "@/modules/accounts/supabase-server";
import { isAdmin } from "@/modules/accounts/roles";
import { createCollection, parseCollectionInput, CollectionInputError, CollectionStorageError } from "@/modules/my-content/collections";
import { json, problemFor } from "@/modules/http/problem";

const problem = problemFor("My Content collection error");

/** Collections are household-wide, so only administrators may create them. */
export async function POST(request: Request) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to manage My Content.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can manage My Content collections.");
  try {
    const input = parseCollectionInput(await request.json().catch(() => null), false);
    return json({ collection: await createCollection({ name: input.name!, ...(input.description !== undefined ? { description: input.description } : {}) }, user.id) }, { status: 201 });
  } catch (error) {
    if (error instanceof CollectionInputError) return problem(400, error.code, error.message);
    if (error instanceof CollectionStorageError) return problem(503, error.code, error.missingTable ? "Collections need the database update. Ask the owner to run the My Content migration." : "Collections are temporarily unavailable. Try again shortly.");
    throw error;
  }
}
