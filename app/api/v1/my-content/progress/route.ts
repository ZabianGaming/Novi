import { getNoviUser } from "@/modules/accounts/supabase-server";
import { CollectionStorageError } from "@/modules/my-content/collections";
import { parseProgressInput, ProgressInputError, saveMyContentProgress } from "@/modules/my-content/progress";
import { json, problemFor } from "@/modules/http/problem";

const problem = problemFor("My Content progress error");

/** Saves where the signed-in person stopped in a My Content video. */
export async function PUT(request: Request) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to save your place.");
  const text = await request.text().catch(() => "");
  if (text.length > 2000) return problem(413, "progress_too_large", "The progress record is too large.");
  try {
    const input = parseProgressInput(JSON.parse(text || "null"));
    return json({ id: input.id, progress: await saveMyContentProgress(user.id, input) });
  } catch (error) {
    if (error instanceof SyntaxError) return problem(400, "invalid_progress", "Send the progress as JSON.");
    if (error instanceof ProgressInputError) return problem(400, "invalid_progress", error.message);
    if (error instanceof CollectionStorageError) return problem(503, "progress_storage_unavailable", error.missingTable ? "Watch progress needs the database update. Ask the owner to run the My Content progress migration." : "Watch progress is temporarily unavailable.");
    throw error;
  }
}
