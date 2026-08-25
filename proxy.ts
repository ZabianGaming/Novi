import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseAuthConfiguration } from "./modules/accounts/supabase-config";

// The acquisition tick is called by the loopback media worker, which holds the
// shared worker token rather than a user session. It authenticates itself in the
// route handler, so user auth must not intercept it first.
const PUBLIC_PATHS = ["/login", "/join", "/auth/callback", "/api/v1/auth/config", "/api/v1/auth/session", "/api/v1/auth/enroll", "/api/v1/acquisition/tick"];

export async function proxy(request: NextRequest) {
  const configuration = getSupabaseAuthConfiguration();
  if (!configuration.configured || PUBLIC_PATHS.some((path) => request.nextUrl.pathname === path || request.nextUrl.pathname.startsWith(`${path}/`))) return NextResponse.next();
  let response = NextResponse.next({ request });
  const supabase = createServerClient(configuration.url!, configuration.publishableKey!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(values) {
        for (const { name, value } of values) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of values) response.cookies.set(name, value, options);
        response.headers.set("cache-control", "private, no-store");
      },
    },
  });
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims as Record<string, unknown> | undefined;
  const email = typeof claims?.email === "string" ? claims.email.toLowerCase() : "";
  const app = claims?.app_metadata && typeof claims.app_metadata === "object" ? claims.app_metadata as Record<string, unknown> : {};
  const allowed = !error && Boolean(claims?.sub) && (email === configuration.ownerEmail || (app.novi_access === true && app.novi_server_id === configuration.serverId));
  if (allowed) return response;
  if (request.nextUrl.pathname.startsWith("/api/")) return Response.json({ type: "https://novi.local/problems/authentication-required", title: "Authentication required", status: 401, detail: "Sign in with an invited Novi account." }, { status: 401, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } });
  const login = request.nextUrl.clone();
  login.pathname = "/login";
  login.search = "";
  login.searchParams.set("returnTo", `${request.nextUrl.pathname}${request.nextUrl.search}`);
  return NextResponse.redirect(login);
}

// Brand assets must stay reachable signed-out: the login page itself renders
// them, and a redirected favicon simply shows no icon.
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png|og.png|novi-logo.png).*)"] };
