"use client";
import { FormEvent, useEffect, useState } from "react";
import { createBrowserClient } from "@supabase/ssr";
import styles from "./settings.module.css";

export function InviteSettings({ user, url, publishableKey }: { user: { displayName: string; email: string; role: "owner" | "admin" | "member" }; url: string; publishableKey: string }) {
  const [message, setMessage] = useState(user.role === "owner" ? "Invitations are restricted to this Novi server." : "Only the server owner can send invitations.");
  const [working, setWorking] = useState(false);
  const [users, setUsers] = useState<Array<{ id: string; email: string; displayName: string; role: "owner" | "admin" | "member"; state: "active" | "pending"; lastSignInAt: string | null }>>([]);
  useEffect(() => { if (user.role !== "owner") return; void refreshUsers(); async function refreshUsers() { const response = await fetch("/api/v1/auth/users", { cache: "no-store" }); if (!response.ok) return; const result = await response.json() as { users?: typeof users }; setUsers(result.users || []); } }, [user.role]);
  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setWorking(true); setMessage("");
    const form = event.currentTarget;
    const input = new FormData(form);
    const response = await fetch("/api/v1/auth/invitations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: input.get("email"), displayName: input.get("displayName") }) });
    const result = await response.json() as { detail?: string; email?: string };
    setMessage(response.ok ? `Invitation sent to ${result.email}.` : result.detail || "Invitation failed.");
    if (response.ok) { form.reset(); const usersResponse = await fetch("/api/v1/auth/users", { cache: "no-store" }); if (usersResponse.ok) setUsers((await usersResponse.json() as { users: typeof users }).users); }
    setWorking(false);
  }
  async function changeRole(userId: string, role: "admin" | "member") {
    const response = await fetch("/api/v1/auth/users", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId, role }) });
    const result = await response.json() as { detail?: string };
    setMessage(response.ok ? `Role updated to ${role}.` : result.detail || "The role change failed.");
    if (response.ok) { const refreshed = await fetch("/api/v1/auth/users", { cache: "no-store" }); if (refreshed.ok) setUsers((await refreshed.json() as { users: typeof users }).users); }
  }

  async function signOut() { await createBrowserClient(url, publishableKey).auth.signOut(); window.location.assign("/login"); }
  return <div className={styles.accountPanel}><div className={styles.accountList}>{(user.role === "owner" && users.length ? users : [{ id: "current", ...user, state: "active" as const, lastSignInAt: null }]).map((member) => <div className={styles.accountRow} key={member.id}><button type="button" aria-pressed={member.email === user.email} disabled><span>{member.displayName.slice(0, 1).toUpperCase()}</span><div><strong>{member.displayName}</strong><small>{member.email} · {member.role}{member.lastSignInAt ? ` · last login ${new Date(member.lastSignInAt).toLocaleDateString()}` : ""}</small></div><b>{member.state}</b></button>{user.role === "owner" && member.role !== "owner" ? <button type="button" onClick={() => void changeRole(member.id, member.role === "admin" ? "member" : "admin")}>{member.role === "admin" ? "Revoke admin" : "Make admin"}</button> : null}</div>)}</div>{user.role === "owner" ? <form onSubmit={invite}><label htmlFor="invite-email">Send a password setup email</label><div><input id="invite-email" name="email" type="email" placeholder="person@example.com" required /><input name="displayName" maxLength={60} placeholder="Display name" /><button type="submit" disabled={working}>{working ? "Sending…" : "Send invite"}</button></div></form> : null}<p aria-live="polite">{message}</p><button type="button" onClick={() => void signOut()}>Sign out</button></div>;
}
