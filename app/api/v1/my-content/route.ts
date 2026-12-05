import { getNoviUser } from "@/modules/accounts/supabase-server";
import { loadMyContent, loadMyContentProgress } from "@/modules/my-content/library";
import { isAdmin } from "@/modules/accounts/roles";
import { TorBoxClientError } from "@/modules/torbox/client";
import { json, problemFor } from "@/modules/http/problem";

const problem = problemFor("My Content error");

/** Personal videos saved to TorBox AirLock; any signed-in household member may watch. */
export async function GET(request?: Request) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to see My Content.");
  try {
    const admin = isAdmin(user);
    const refresh = admin && request !== undefined && new URL(request.url).searchParams.get("refresh") === "imports";
    const [content, progress] = await Promise.all([loadMyContent(admin, undefined, refresh), loadMyContentProgress(user.id)]);
    return json({ ...content, ...progress });
  }
  catch (error) {
    if (error instanceof TorBoxClientError) return problem(error.status, error.code, error.message);
    return problem(502, "torbox_unavailable", "TorBox is temporarily unavailable. Try again shortly.");
  }
}
