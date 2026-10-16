"use client";
import { FormEvent, useState } from "react";
import { createBrowserClient } from "@supabase/ssr";
import { completeNoviSignIn } from "@/modules/accounts/complete-sign-in";
import styles from "./login.module.css";

export function LoginClient({ configured, url, publishableKey, returnTo, error }: { configured: boolean; url: string | null; publishableKey: string | null; returnTo: string; error: string | null }) {
  const [message, setMessage] = useState(error ? "The sign-in link could not be completed. Ask the server owner for a new invitation." : "");
  const [working, setWorking] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!url || !publishableKey) return;
    const form = new FormData(event.currentTarget);
    setWorking(true);
    setMessage("");
    try {
      const client = createBrowserClient(url, publishableKey);
      const { error: signInError } = await client.auth.signInWithPassword({ email: String(form.get("email") || "").trim(), password: String(form.get("password") || "") });
      if (signInError) { setMessage(signInError.message); setWorking(false); return; }
      await completeNoviSignIn(client);
      window.location.assign(returnTo);
    } catch (failure) { setMessage(failure instanceof Error ? failure.message : "Novi could not reach the sign-in service. Try again."); setWorking(false); }
  }

  if (!configured) return <div className={styles.setup}><strong>Authentication setup required.</strong><p>Novi is locked because its Supabase configuration is incomplete. The server owner must restore SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY), and NOVI_OWNER_EMAIL in <code>.env.local</code>, then restart Novi. Existing accounts and saved content remain intact.</p></div>;
  return <><form className={styles.form} onSubmit={submit} suppressHydrationWarning><label suppressHydrationWarning>Email<input name="email" type="email" inputMode="email" autoComplete="email" required suppressHydrationWarning /></label><label suppressHydrationWarning>Password<input name="password" type="password" autoComplete="current-password" minLength={8} required suppressHydrationWarning /></label><button type="submit" disabled={working}>{working ? "Signing in..." : "Sign in"}</button><p className={message ? styles.error : undefined} aria-live="polite">{message || "Access is limited to approved Novi accounts."}</p></form><div className={styles.setup}><p>Have a server code?</p><a href="/join">Create account</a></div></>;
}
