"use client";
import { FormEvent, useEffect, useState } from "react";
import styles from "./join.module.css";

export function JoinServerClient({ available, publicUrl }: { available: boolean; publicUrl: string }) {
  const [message, setMessage] = useState(available ? "The access code is used only for initial enrollment." : "This server has not enabled enrollment yet.");
  const [working, setWorking] = useState(false);
  const [sent, setSent] = useState(false);
  const [serverUrl, setServerUrl] = useState(publicUrl);

  useEffect(() => { setServerUrl(window.location.origin); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const input = new FormData(form);
    setWorking(true);
    setMessage("Validating server access...");
    try {
      const response = await fetch("/api/v1/auth/enroll", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ serverUrl: input.get("serverUrl"), accessCode: input.get("accessCode"), email: input.get("email") }) });
      const result = await responsePayload(response);
      if (!response.ok) throw new Error(result.detail || "Novi could not enroll this account.");
      setSent(true);
      setMessage(result.detail || "Check your email to create your password.");
      form.reset();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Novi could not enroll this account."); }
    finally { setWorking(false); }
  }

  return <form className={styles.form} onSubmit={submit} suppressHydrationWarning><input name="serverUrl" type="hidden" value={serverUrl} /><label suppressHydrationWarning>Server access code<input name="accessCode" type="password" minLength={10} maxLength={128} required autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} suppressHydrationWarning /></label><label suppressHydrationWarning>Email address<input name="email" type="email" required autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} suppressHydrationWarning /></label><button type="submit" disabled={!available || working || sent}>{working ? "Checking access..." : sent ? "Email sent" : "Create account"}</button><p aria-live="polite">{message}</p></form>;
}

async function responsePayload(response: Response) {
  const text = await response.text();
  try { return JSON.parse(text) as { detail?: string }; }
  catch { return { detail: response.ok ? "Novi returned an unreadable response." : `The server could not complete enrollment (${response.status}).` }; }
}
