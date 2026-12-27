"use client";
import { FormEvent, useState } from "react";
import { createBrowserClient } from "@supabase/ssr";
import styles from "./setup.module.css";

/** With `link`, the emailed token sets the password; otherwise the signed-in session does. */
export function SetupClient({ url, publishableKey, link }: { url: string; publishableKey: string; link?: { token: string; email: string; displayName: string } }) {
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setWorking(true); setMessage("");
    const input = new FormData(event.currentTarget);
    const password = String(input.get("password") || "");
    const confirmation = String(input.get("confirmation") || "");
    const displayName = String(input.get("displayName") || "").trim().slice(0, 60);
    if (password !== confirmation) { setMessage("Passwords do not match."); setWorking(false); return; }
    try {
      const client = createBrowserClient(url, publishableKey);
      if (link) {
        const response = await fetch("/api/v1/auth/setup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: link.token, displayName, password }) });
        if (!response.ok) { const failure = await response.json().catch(() => ({})) as { detail?: string }; setMessage(failure.detail || "Novi could not save your password. Try again."); setWorking(false); return; }
        const { error } = await client.auth.signInWithPassword({ email: link.email, password });
        // The password is saved, so a failed automatic sign-in only means signing in by hand.
        window.location.replace(error ? "/login" : "/"); return;
      }
      const { error } = await client.auth.updateUser({ password, data: { display_name: displayName } });
      if (error) { setMessage(error.message); setWorking(false); return; }
      window.location.assign("/");
    } catch { setMessage("Novi could not be reached. Try again."); setWorking(false); }
  }
  return <form className={styles.form} onSubmit={submit}>{link ? <label>Email<input name="email" type="email" autoComplete="username" value={link.email} readOnly /></label> : null}<label>Display name<input name="displayName" maxLength={60} autoComplete="name" defaultValue={link?.displayName} required /></label><label>New password<input name="password" type="password" minLength={10} maxLength={72} autoComplete="new-password" required /></label><label>Confirm password<input name="confirmation" type="password" minLength={10} maxLength={72} autoComplete="new-password" required /></label><button type="submit" disabled={working}>{working ? "Saving…" : "Finish setup"}</button><p aria-live="polite">{message}</p></form>;
}
