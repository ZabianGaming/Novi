"use client";
import { FormEvent, useState } from "react";
import { createBrowserClient } from "@supabase/ssr";
import styles from "./setup.module.css";

export function SetupClient({ url, publishableKey }: { url: string; publishableKey: string }) {
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setWorking(true); setMessage("");
    const input = new FormData(event.currentTarget);
    const password = String(input.get("password") || "");
    const confirmation = String(input.get("confirmation") || "");
    if (password !== confirmation) { setMessage("Passwords do not match."); setWorking(false); return; }
    const client = createBrowserClient(url, publishableKey);
    const { error } = await client.auth.updateUser({ password, data: { display_name: String(input.get("displayName") || "").trim().slice(0, 60) } });
    if (error) { setMessage(error.message); setWorking(false); return; }
    window.location.assign("/");
  }
  return <form className={styles.form} onSubmit={submit}><label>Display name<input name="displayName" maxLength={60} autoComplete="name" required /></label><label>New password<input name="password" type="password" minLength={10} autoComplete="new-password" required /></label><label>Confirm password<input name="confirmation" type="password" minLength={10} autoComplete="new-password" required /></label><button type="submit" disabled={working}>{working ? "Saving…" : "Finish setup"}</button><p aria-live="polite">{message}</p></form>;
}
