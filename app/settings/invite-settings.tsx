"use client";
import { FormEvent, useEffect, useState } from "react";
import { createBrowserClient } from "@supabase/ssr";
import styles from "./settings.module.css";

type UserRole = "owner" | "admin" | "member";
type ServerUser = { id: string; email: string; displayName: string; role: UserRole; state: "active" | "pending"; lastSignInAt: string | null };

export function InviteSettings({ user, url, publishableKey, manageAccounts = true }: { user: { displayName: string; email: string; role: UserRole }; url: string; publishableKey: string; manageAccounts?: boolean }) {
  const admin = manageAccounts && (user.role === "owner" || user.role === "admin");
  const [message, setMessage] = useState(!manageAccounts ? "" : admin ? "Invitations are restricted to this Novi server." : "Only server administrators can send invitations.");
  const [working, setWorking] = useState(false);
  const [users, setUsers] = useState<ServerUser[]>([]);

  async function refreshUsers() {
    const response = await fetch("/api/v1/auth/users", { cache: "no-store" });
    if (!response.ok) return;
    const result = await response.json() as { users?: ServerUser[] };
    setUsers(result.users || []);
  }

  useEffect(() => { if (!admin) return; const timer = setTimeout(() => void refreshUsers(), 0); return () => clearTimeout(timer); }, [admin]);

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWorking(true);
    setMessage("");
    const form = event.currentTarget;
    const input = new FormData(form);
    try {
      const response = await fetch("/api/v1/auth/invitations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: input.get("email"), displayName: input.get("displayName") }) });
      const result = await responsePayload(response);
      setMessage(response.ok ? `Invitation sent to ${result.email}.` : result.detail || "Invitation failed.");
      if (response.ok) { form.reset(); await refreshUsers(); }
    } catch { setMessage("Novi could not reach the invitation service. Try again."); }
    finally { setWorking(false); }
  }

  async function changeRole(userId: string, role: "admin" | "member") {
    const response = await fetch("/api/v1/auth/users", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId, role }) });
    const result = await response.json() as { detail?: string };
    setMessage(response.ok ? `Role updated to ${role}.` : result.detail || "The role change failed.");
    if (response.ok) await refreshUsers();
  }

  async function signOut() { await createBrowserClient(url, publishableKey).auth.signOut(); window.location.assign("/login"); }

  const visibleUsers: ServerUser[] = admin && users.length ? users : [{ id: "current", ...user, state: "active", lastSignInAt: null }];
  return <div className={styles.accountPanel}><div className={`${styles.accountList} ${styles.memberList}`}>{visibleUsers.map((member) => <div className={styles.accountRow} key={member.id}><div className={styles.memberIdentity}><span className={styles.memberAvatar}>{member.displayName.slice(0, 1).toUpperCase()}</span><div className={styles.memberCopy}><strong>{member.displayName}</strong><small>{member.email}</small><small>{member.role}{member.lastSignInAt ? ` · Last login ${new Date(member.lastSignInAt).toLocaleDateString()}` : ""}</small></div><b>{member.state}</b></div>{admin && user.role === "owner" && member.role !== "owner" ? <button type="button" onClick={() => void changeRole(member.id, member.role === "admin" ? "member" : "admin")}>{member.role === "admin" ? "Revoke admin" : "Make admin"}</button> : null}</div>)}</div>{admin ? <form className={styles.inviteForm} onSubmit={invite}><h3>Invite someone</h3><p>Send an email to set up their password and access this Novi server.</p><div className={styles.inviteFields}><label htmlFor="invite-email">Email address<input id="invite-email" name="email" type="email" inputMode="email" autoComplete="email" placeholder="person@example.com" required disabled={working} /></label><label htmlFor="invite-name">Display name<input id="invite-name" name="displayName" maxLength={60} autoComplete="name" placeholder="Name" disabled={working} /></label><button type="submit" disabled={working}>{working ? "Sending…" : "Send invite"}</button></div></form> : null}<p aria-live="polite">{message}</p><button type="button" onClick={() => void signOut()}>Sign out</button></div>;
}

async function responsePayload(response: Response) {
  const text = await response.text();
  try { return JSON.parse(text) as { detail?: string; email?: string }; }
  catch { return { detail: response.ok ? "Novi returned an unreadable response." : `The server could not complete the invitation (${response.status}).` }; }
}
