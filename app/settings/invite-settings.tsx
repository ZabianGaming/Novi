"use client";
import { FormEvent, useState } from "react";
import { createBrowserClient } from "@supabase/ssr";
import styles from "./settings.module.css";

export function InviteSettings({ user, url, publishableKey }: { user: { displayName: string; email: string; role: "owner" | "member" }; url: string; publishableKey: string }) {
  const [message, setMessage] = useState(user.role === "owner" ? "Invitations are restricted to this Novi server." : "Only the server owner can send invitations.");
  const [working, setWorking] = useState(false);
  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setWorking(true); setMessage("");
    const form = event.currentTarget;
    const input = new FormData(form);
    const response = await fetch("/api/v1/auth/invitations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: input.get("email"), displayName: input.get("displayName") }) });
    const result = await response.json() as { detail?: string; email?: string };
    setMessage(response.ok ? `Invitation sent to ${result.email}.` : result.detail || "Invitation failed.");
    if (response.ok) form.reset();
    setWorking(false);
  }
  async function signOut() { await createBrowserClient(url, publishableKey).auth.signOut(); window.location.assign("/login"); }
  return <div className={styles.accountPanel}><div className={styles.accountList}><button type="button" aria-pressed="true"><span>{user.displayName.slice(0, 1).toUpperCase()}</span><div><strong>{user.displayName}</strong><small>{user.email} · {user.role}</small></div><b>Active</b></button></div>{user.role === "owner" ? <form onSubmit={invite}><label htmlFor="invite-email">Invite a user</label><div><input id="invite-email" name="email" type="email" placeholder="person@example.com" required /><input name="displayName" maxLength={60} placeholder="Display name" /><button type="submit" disabled={working}>{working ? "Sending…" : "Send invite"}</button></div></form> : null}<p aria-live="polite">{message}</p><button type="button" onClick={() => void signOut()}>Sign out</button></div>;
}
