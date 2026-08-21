"use client";
import { FormEvent, useState } from "react";
import styles from "./join.module.css";

export function JoinServerClient({ available, publicUrl }: { available: boolean; publicUrl: string }) {
  const [message, setMessage] = useState(available ? "The access code is used only for initial enrollment." : "This server has not enabled enrollment yet.");
  const [working, setWorking] = useState(false); const [sent, setSent] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget; const input = new FormData(form); setWorking(true); setMessage("Validating server access…");
    try {
      const response = await fetch("/api/v1/auth/enroll", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ serverUrl: input.get("serverUrl"), accessCode: input.get("accessCode"), email: input.get("email") }) });
      const result = await response.json() as { detail?: string };
      if (!response.ok) throw new Error(result.detail || "Novi could not enroll this account.");
      setSent(true); setMessage(result.detail || "Check your email to create your password."); form.reset();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Novi could not enroll this account."); }
    finally { setWorking(false); }
  }
  return <form className={styles.form} onSubmit={submit} suppressHydrationWarning><label suppressHydrationWarning>Server URL<input name="serverUrl" type="url" defaultValue={publicUrl} placeholder="http://192.168.1.20:3000" required autoComplete="url" suppressHydrationWarning /></label><label suppressHydrationWarning>Server access code<input name="accessCode" type="password" minLength={10} maxLength={128} required autoComplete="one-time-code" suppressHydrationWarning /></label><label suppressHydrationWarning>Email address<input name="email" type="email" required autoComplete="email" suppressHydrationWarning /></label><button type="submit" disabled={!available || working || sent}>{working ? "Checking access…" : sent ? "Email sent" : "Create account"}</button><p aria-live="polite">{message}</p></form>;
}
