import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { curatedLinksDelete, curatedLinksGet, curatedLinksPost, curatedLinksResponse } from "@/modules/acquisition/curated-links-api";
import { NO_STORE } from "@/modules/http/problem";

export async function GET(request: Request) {
  return admin(() => curatedLinksGet(new URL(request.url)));
}

export async function POST(request: Request) {
  return admin(() => curatedLinksPost(request));
}

export async function DELETE(request: Request) {
  return admin(() => curatedLinksDelete(new URL(request.url)));
}

async function admin(action: () => Promise<unknown>) {
  const user = await getNoviUser();
  if (!user) return Response.json({ detail: "Sign in to manage saved links." }, { status: 401, headers: NO_STORE });
  if (!isAdmin(user)) return Response.json({ detail: "Only administrators can manage saved links." }, { status: 403, headers: NO_STORE });
  return curatedLinksResponse(action);
}
