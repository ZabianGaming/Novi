import { getNoviUser } from "@/modules/accounts/supabase-server";
import { personalDataProblem } from "@/modules/accounts/personal-data-error";
import { readContinueDismissals, dismissContinueTitle } from "@/modules/playback/continue-store";
import { continueTitleKey, validContinueTarget } from "@/modules/playback/continue-dismissals";
import { NO_STORE } from "@/modules/http/problem";

const headers = NO_STORE;
export async function GET() {
  const user = await getNoviUser();
  if (!user) return Response.json({ detail: "Sign in to load Continue Watching." }, { status: 401, headers });
  try { return Response.json({ userId: user.id, dismissals: await readContinueDismissals(user.id) }, { headers }); }
  catch (error) { return personalDataProblem(error, "Continue Watching error"); }
}
export async function PUT(request: Request) {
  const user = await getNoviUser();
  if (!user) return Response.json({ detail: "Sign in to update Continue Watching." }, { status: 401, headers });
  let value: unknown; try { value = await request.json(); } catch { return Response.json({ detail: "A title is required." }, { status: 400, headers }); }
  if (!validContinueTarget(value)) return Response.json({ detail: "A valid movie or series is required." }, { status: 400, headers });
  if (value.expectedUserId !== user.id) return Response.json({ detail: "The account changed. Refresh and try again." }, { status: 409, headers });
  try { return Response.json({ userId: user.id, dismissals: await dismissContinueTitle(user.id, continueTitleKey(value)) }, { headers }); }
  catch (error) { return personalDataProblem(error, "Continue Watching error"); }
}
