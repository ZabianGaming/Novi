"use client";
import { useEffect, useState } from "react";
import { createBrowserClient } from "@supabase/ssr";
import { completeNoviSignIn } from "@/modules/accounts/complete-sign-in";

export function AuthCallbackClient({ configured, url, publishableKey }: { configured: boolean; url: string | null; publishableKey: string | null }) {
  const [message, setMessage] = useState(configured ? "Securing your Novi session…" : "Supabase authentication is not configured.");

  useEffect(() => {
    if (!configured || !url || !publishableKey) return;
    let cancelled = false;
    void complete();
    async function complete() {
      const locationUrl = new URL(window.location.href);
      const hash = new URLSearchParams(locationUrl.hash.slice(1));
      const code = locationUrl.searchParams.get("code");
      const accessToken = hash.get("access_token");
      const refreshToken = hash.get("refresh_token");
      const next = safePath(locationUrl.searchParams.get("next"));
      const client = createBrowserClient(url!, publishableKey!);
      const result = accessToken && refreshToken
        ? await client.auth.setSession({ access_token: accessToken, refresh_token: refreshToken })
        : code ? await client.auth.exchangeCodeForSession(code) : { error: new Error(hash.get("error_description") || "The invitation link is invalid or expired.") };
      if (cancelled) return;
      if (result.error) { setMessage(result.error.message); window.history.replaceState(null, "", "/auth/callback"); return; }
      try { await completeNoviSignIn(client); }
      catch (failure) { if (!cancelled) { setMessage(failure instanceof Error ? failure.message : "Novi could not confirm account access."); window.history.replaceState(null, "", "/auth/callback"); } return; }
      if (cancelled) return;
      window.location.replace(next);
    }
    return () => { cancelled = true; };
  }, [configured, publishableKey, url]);

  return <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", background: "#040512", color: "#fff", fontFamily: "Inter, system-ui, sans-serif" }}><section style={{ textAlign: "center", padding: "2rem" }}><img data-novi-brand-artwork="" src="/novi-logo.png" alt="Novi" width={260} height={92} style={{ maxWidth: "80vw", height: "auto" }} /><p role="status" aria-live="polite">{message}</p></section></main>;
}

function safePath(value: string | null) { return value?.startsWith("/") && !value.startsWith("//") ? value : "/account/setup"; }
