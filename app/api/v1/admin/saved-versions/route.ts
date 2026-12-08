import { getNoviUser } from "@/modules/accounts/supabase-server";
import { isAdmin } from "@/modules/accounts/roles";
import { savedVersionsGet, savedVersionsPost, savedVersionsResponse } from "@/modules/acquisition/saved-versions-api";
import { NO_STORE } from "@/modules/http/problem";

export async function GET(request: Request) {
  return admin(() => savedVersionsGet(new URL(request.url)));
}

export async function POST(request: Request) {
  return admin(() => savedVersionsPost(request));
}

async function admin(action: () => Promise<unknown>) {
  const user = await getNoviUser();
  if (!user) return Response.json({ detail: "Sign in to manage saved versions." }, { status: 401, headers: NO_STORE });
  if (!isAdmin(user)) return Response.json({ detail: "Only administrators can manage saved versions." }, { status: 403, headers: NO_STORE });
  return savedVersionsResponse(action);
}
