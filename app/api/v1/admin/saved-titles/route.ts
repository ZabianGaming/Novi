import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { readTitleLinksBody, titleLinkDependencies, titleLinksGet, titleLinksPost, titleLinksResponse } from "@/modules/acquisition/title-links-api";
import { NO_STORE } from "@/modules/http/problem";
import { readAccountStreamingProfile } from "@/modules/profiles/account-streaming-profile";

export async function GET(request: Request) {
  return admin(async () => titleLinksGet(new URL(request.url), await titleLinkDependencies()));
}

export async function POST(request: Request) {
  // New links are judged by the administrator's own quality preset.
  return admin(async userId => {
    const body = await readTitleLinksBody(request);
    const { preset } = await readAccountStreamingProfile(userId).catch(() => ({ preset: undefined }));
    return titleLinksPost(body, await titleLinkDependencies(preset));
  });
}

async function admin(action: (userId: string) => Promise<unknown>) {
  const user = await getNoviUser();
  if (!user) return Response.json({ detail: "Sign in to manage saved links." }, { status: 401, headers: NO_STORE });
  if (!isAdmin(user)) return Response.json({ detail: "Only administrators can manage saved links." }, { status: 403, headers: NO_STORE });
  return titleLinksResponse(() => action(user.id));
}
