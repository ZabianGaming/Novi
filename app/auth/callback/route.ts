import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/modules/accounts/supabase-server";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const next = safePath(url.searchParams.get("next"));
  const client = await createSupabaseServerClient();
  if (!code || !client) return NextResponse.redirect(new URL("/login?error=invalid_callback", url.origin));
  const { error } = await client.auth.exchangeCodeForSession(code);
  return NextResponse.redirect(new URL(error ? "/login?error=invite_exchange_failed" : next, url.origin));
}
function safePath(value: string | null) { return value?.startsWith("/") && !value.startsWith("//") ? value : "/"; }
