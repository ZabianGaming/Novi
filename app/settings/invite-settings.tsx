"use client";
import { FormEvent, useEffect, useRef, useState } from "react";
import { createBrowserClient } from "@supabase/ssr";
import styles from "./settings.module.css";

type UserRole = "owner" | "admin" | "member";
type SetupLink = { state: "invited" | "reset"; email: string; link: string; lifetime: string };
type ServerUser = { id: string; email: string; displayName: string; role: UserRole; state: "active" | "pending"; lastSignInAt: string | null };

export function InviteSettings({ user, url, publishableKey, manageAccounts = true }: { user: { displayName: string; email: string; role: UserRole }; url: string; publishableKey: string; manageAccounts?: boolean }) {
  const admin = manageAccounts && (user.role === "owner" || user.role === "admin");
  const [message, setMessage] = useState(!manageAccounts ? "" : admin ? "" : "Only server administrators can invite people.");
  const [working, setWorking] = useState(false);
  const [setupLink, setSetupLink] = useState<SetupLink | null>(null);
  const [copied, setCopied] = useState(false);
  const linkRef = useRef<HTMLInputElement>(null);
  const copyRef = useRef<HTMLButtonElement>(null);
  const [users, setUsers] = useState<ServerUser[]>([]);

  async function refreshUsers() {
    const response = await fetch("/api/v1/auth/users", { cache: "no-store" });
    if (!response.ok) return;
    const result = await response.json() as { users?: ServerUser[] };
    setUsers(result.users || []);
  }

  useEffect(() => { if (!admin) return; const timer = setTimeout(() => void refreshUsers(), 0); return () => clearTimeout(timer); }, [admin]);

  // Brings the new link into view, including when it was made from a row far above.
  useEffect(() => { if (setupLink) copyRef.current?.focus(); }, [setupLink]);

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const input = new FormData(form);
    if (await createLink(String(input.get("email") || ""), String(input.get("displayName") || ""))) form.reset();
  }

  async function createLink(email: string, displayName = "") {
    setWorking(true);
    setMessage("");
    setSetupLink(null);
    setCopied(false);
    try {
      const response = await fetch("/api/v1/auth/invitations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, displayName }) });
      const result = await responsePayload(response);
      if (!response.ok) { setMessage(result.detail || "Novi could not create the link."); return false; }
      if (result.state === "added") setMessage(`${result.email} already has a Novi account and can now sign in here with their existing password. No link is needed.`);
      else if (result.link) setSetupLink(result as SetupLink);
      else { setMessage(result.detail || "Novi could not create the link."); return false; }
      await refreshUsers().catch(() => {});
      return true;
    } catch { setMessage("Novi could not be reached. Try again."); return false; }
    finally { setWorking(false); }
  }

  async function copyLink() {
    if (!setupLink) return;
    try { await navigator.clipboard.writeText(setupLink.link); setCopied(true); setMessage("Link copied."); }
    catch { linkRef.current?.select(); setMessage("Your browser blocked copying. The link is selected, so you can copy it yourself."); }
  }

  async function changeRole(userId: string, role: "admin" | "member") {
    const response = await fetch("/api/v1/auth/users", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId, role }) });
    const result = await response.json() as { detail?: string };
    setMessage(response.ok ? `Role updated to ${role}.` : result.detail || "The role change failed.");
    if (response.ok) await refreshUsers();
  }

  async function signOut() { await createBrowserClient(url, publishableKey).auth.signOut(); window.location.assign("/login"); }

  const visibleUsers: ServerUser[] = admin && users.length ? users : [{ id: "current", ...user, state: "active", lastSignInAt: null }];
  return <div className={styles.accountPanel}><div className={`${styles.accountList} ${styles.memberList}`}>{visibleUsers.map((member) => <div className={styles.accountRow} key={member.id}><div className={styles.memberIdentity}><span className={styles.memberAvatar}>{member.displayName.slice(0, 1).toUpperCase()}</span><div className={styles.memberCopy}><strong>{member.displayName}</strong><small>{member.email}</small><small>{member.role}{member.lastSignInAt ? ` · Last login ${new Date(member.lastSignInAt).toLocaleDateString()}` : ""}</small></div><b>{member.state}</b></div>{admin && (user.role === "owner" ? member.role !== "owner" : member.role === "member") ? <button type="button" disabled={working} title={member.state === "pending" ? "Replaces the previous invitation link" : "Creates a link for choosing a new password"} onClick={() => void createLink(member.email)}>{member.state === "pending" ? "New invite link" : "Password link"}</button> : null}{admin && user.role === "owner" && member.role !== "owner" ? <button type="button" onClick={() => void changeRole(member.id, member.role === "admin" ? "member" : "admin")}>{member.role === "admin" ? "Revoke admin" : "Make admin"}</button> : null}</div>)}</div>{admin ? <form className={styles.inviteForm} onSubmit={invite}><h3>Invite someone</h3><p>Create a link, then send it to them by text, chat or email. They open it to choose their password.</p><div className={styles.inviteFields}><label htmlFor="invite-email">Email address<input id="invite-email" name="email" type="email" inputMode="email" autoComplete="off" placeholder="person@example.com" required disabled={working} /></label><label htmlFor="invite-name">Display name<input id="invite-name" name="displayName" maxLength={60} autoComplete="off" placeholder="Name" disabled={working} /></label><button type="submit" disabled={working}>{working ? "Creating…" : "Create invite link"}</button></div></form> : null}{setupLink ? <div className={styles.setupLink}><h3>{setupLink.state === "reset" ? "Password link" : "Invite link"} for {setupLink.email}</h3><p>{setupLink.state === "reset" ? `They can use it once to choose a new password, within ${setupLink.lifetime}. Their current password keeps working until then.` : `It works until they choose a password, for up to ${setupLink.lifetime}.`} Send it only to them, because anyone with the link can set the password. Novi won’t show it again, and creating another replaces it.</p><div><input ref={linkRef} aria-label="Link to copy" readOnly value={setupLink.link} onFocus={(event) => event.currentTarget.select()} /><button ref={copyRef} type="button" onClick={() => void copyLink()}>{copied ? "Copied" : "Copy link"}</button></div></div> : null}<p aria-live="polite">{message}</p><button type="button" onClick={() => void signOut()}>Sign out</button></div>;
}

async function responsePayload(response: Response) {
  const text = await response.text();
  try { return JSON.parse(text) as { detail?: string; email?: string; state?: string; link?: string }; }
  catch { return { detail: response.ok ? "Novi returned an unreadable response." : `The server could not complete the invitation (${response.status}).` }; }
}
