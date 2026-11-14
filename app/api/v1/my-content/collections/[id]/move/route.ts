import { getNoviUser } from "@/modules/accounts/supabase-server";
import { isAdmin } from "@/modules/accounts/roles";
import { moveCollection, CollectionStorageError } from "@/modules/my-content/collections";
import { json, problemFor } from "@/modules/http/problem";

const problem = problemFor("My Content collection error");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Moves a collection one place up or down; at either end it is left where it is. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to manage My Content.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can manage My Content collections.");
  const { id } = await context.params;
  if (!UUID.test(id)) return problem(404, "collection_not_found", "That collection no longer exists.");
  const input = await request.json().catch(() => null) as { direction?: unknown } | null;
  if (input?.direction !== "up" && input?.direction !== "down") return problem(400, "invalid_direction", "Move a collection up or down.");
  try {
    const collections = await moveCollection(id, input.direction);
    return collections ? json({ collections }) : problem(404, "collection_not_found", "That collection no longer exists.");
  } catch (error) {
    if (error instanceof CollectionStorageError) return problem(503, error.code, error.missingTable ? "Collections need the database update. Ask the owner to run the My Content migration." : "Collections are temporarily unavailable. Try again shortly.");
    throw error;
  }
}
