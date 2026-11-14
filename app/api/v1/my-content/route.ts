import { getNoviUser } from "@/modules/accounts/supabase-server";
import { listMyContent } from "@/modules/my-content/library";
import { TorBoxClientError } from "@/modules/torbox/client";
import { json, problemFor } from "@/modules/http/problem";

const problem = problemFor("My Content error");

/** Personal videos saved to TorBox AirLock; any signed-in household member may watch. */
export async function GET() {
  if (!await getNoviUser()) return problem(401, "authentication_required", "Sign in to see My Content.");
  try { return json({ items: await listMyContent() }); }
  catch (error) {
    if (error instanceof TorBoxClientError) return problem(error.status, error.code, error.message);
    return problem(502, "torbox_unavailable", "TorBox is temporarily unavailable. Try again shortly.");
  }
}
