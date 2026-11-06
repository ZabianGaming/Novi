import { getNoviUser } from "@/modules/accounts/supabase-server";
import template from "../../../installer/webos/standalone/index.html?raw";
import icon from "../../../installer/webos/icon.png?inline";
import { hostedTvDocument } from "../hosted-document";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const headers = { "cache-control": "private, no-store" };
  const user = await getNoviUser();
  if (!user) {
    const target = new URL("/login", request.url);
    target.searchParams.set("returnTo", "/tv/app" + new URL(request.url).search);
    return new Response(null, { status: 307, headers: { ...headers, location: target.href } });
  }
  return new Response(hostedTvDocument(template, user.id, icon), { headers: {
    ...headers, "content-type": "text/html; charset=utf-8", "x-content-type-options": "nosniff",
  } });
}
