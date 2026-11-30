import { cloudRequestGuard } from "./modules/deployment/capabilities";
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseAuthConfiguration } from "./modules/accounts/supabase-config";
import { requestGuard } from "./modules/security/request-policy";
import { returnTo } from "./modules/security/return-to";

// The acquisition tick is called by the loopback media worker, which holds the
// shared worker token rather than a user session. It authenticates itself in the
// route handler, so user auth must not intercept it first.
const PUBLIC_PATHS = ["/tv/connect", "/login", "/join", "/auth/callback", "/api/v1/auth/config", "/api/v1/auth/session", "/api/v1/auth/access", "/api/v1/auth/enroll", "/api/v1/auth/tv-pairing", "/api/v1/acquisition/tick", "/api/v1/internal", "/api/v1/system/ping", "/api/v1/system/connection-info", "/api/v1/playback/sessions"];

export async function proxy(request: NextRequest) {
  const blocked = requestGuard(request); if (blocked) return secure(blocked, request);
  const configuration = getSupabaseAuthConfiguration();
  const offlineAsset = ["/offline.html", "/offline-player.css", "/offline-player.js", "/offline-core.js", "/offline-sync.js", "/offline-app.js", "/offline-sw.js"].includes(request.nextUrl.pathname) && ["GET", "HEAD"].includes(request.method);
  // Check configuration before any operational/token-authenticated exceptions.
  // An absent key must never turn a family server into an anonymous owner server.
  if (!configuration.configured && !configuration.testMode) {
    const setupRead = ["GET", "HEAD"].includes(request.method) && ["/login", "/api/v1/auth/config", "/api/v1/auth/session"].includes(request.nextUrl.pathname);
    if (setupRead || offlineAsset) { const result = secure(NextResponse.next(), request); result.headers.set("cache-control", "private, no-store"); return result; }
    if (request.nextUrl.pathname.startsWith("/api/") || !["GET", "HEAD"].includes(request.method)) return secure(Response.json({ type: "https://novi.local/problems/auth-configuration-unavailable", title: "Authentication setup required", status: 503, detail: "The server's authentication configuration is incomplete. Ask the owner to restore it." }, { status: 503, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }), request);
    const login = request.nextUrl.clone(); login.pathname = "/login"; login.search = "";
    login.searchParams.set("returnTo", returnTo(request));
    const result = secure(NextResponse.redirect(login), request); result.headers.set("cache-control", "private, no-store"); return result;
  }
  const downloadHandoff = request.method === "GET" || request.method === "HEAD" ? (/^\/downloads\/[a-f0-9-]{36}\/save$/i.test(request.nextUrl.pathname) || /^\/api\/v1\/downloads\/[a-f0-9-]{36}\/file$/i.test(request.nextUrl.pathname)) && request.nextUrl.searchParams.has("ticket") : false;
  // Signed My Content artwork: the HMAC in `sig` is the access check, so <img> tags work on the TV too.
  const signedArtwork = ["GET", "HEAD"].includes(request.method) && /^\/api\/v1\/my-content\/images\/[0-9a-f-]{36}\/(poster|wallpaper)\/\d{1,15}$/i.test(request.nextUrl.pathname) && request.nextUrl.searchParams.has("sig");
  if (configuration.testMode || offlineAsset || sharedTvAsset(request) || downloadHandoff || signedArtwork || (request.nextUrl.pathname === "/api/v1/tv/standalone" && ["GET", "POST", "OPTIONS"].includes(request.method)) || PUBLIC_PATHS.some((path) => request.nextUrl.pathname === path || request.nextUrl.pathname.startsWith(`${path}/`))) { const result = secure(cloudRequestGuard(request.nextUrl.pathname) ?? NextResponse.next(), request); if (offlineAsset) result.headers.set("cache-control", "no-cache"); if (downloadHandoff) { result.headers.set("referrer-policy", "no-referrer"); result.headers.set("cache-control", "private, no-store"); } return result; }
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
  if (allowed) return secure(cloudRequestGuard(request.nextUrl.pathname) ?? response, request);
  if (request.nextUrl.pathname.startsWith("/api/")) return secure(Response.json({ type: "https://novi.local/problems/authentication-required", title: "Authentication required", status: 401, detail: "Sign in with an invited Novi account." }, { status: 401, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }), request);
  const login = request.nextUrl.clone();
  login.pathname = "/login";
  login.search = "";
  login.searchParams.set("returnTo", returnTo(request));
  return secure(NextResponse.redirect(login), request);
}

function sharedTvAsset(request: NextRequest) {
  return ["GET", "HEAD"].includes(request.method) && /^\/tv\/assets\/(?:launcher\.(?:css|js)|player\.js|pairing\.(?:css|js)|qr-generator\.js)$/.test(request.nextUrl.pathname);
}

function secure<T extends Response>(response:T,request:NextRequest){if(!sharedTvAsset(request)&&(request.nextUrl.pathname==="/"||/^\/tv(?:\/|$)/.test(request.nextUrl.pathname)))response.headers.set("cache-control","private, no-store");response.headers.set("x-content-type-options","nosniff");response.headers.set("referrer-policy","same-origin");response.headers.set("permissions-policy","camera=(), microphone=(), geolocation=()");response.headers.set("x-frame-options","SAMEORIGIN");response.headers.set("content-security-policy","frame-ancestors 'self'");response.headers.set("x-novi-request-id",request.headers.get("x-novi-request-id")?.match(/^[A-Za-z0-9._:-]{8,128}$/)?.[0]||crypto.randomUUID());return response}

// Brand assets must stay reachable signed-out: the login page itself renders
// them, and a redirected favicon simply shows no icon.
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png|apple-touch-icon.png|icon-192.png|icon-512.png|manifest.webmanifest|og.png|novi-logo.png).*)"] };
