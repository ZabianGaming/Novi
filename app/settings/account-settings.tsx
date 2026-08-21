"use client";

import { FormEvent, useEffect, useState } from "react";
import { createLocalAccount, getAccounts, getActiveAccount, setActiveAccount } from "@/modules/accounts/client";
import type { UserAccount } from "@/modules/accounts/model";
import styles from "./settings.module.css";

export function AccountSettings() {
  const [accounts, setAccounts] = useState<UserAccount[]>([]);
  const [activeId, setActiveId] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => { const frame = requestAnimationFrame(() => { setAccounts(getAccounts()); setActiveId(getActiveAccount().id); }); return () => cancelAnimationFrame(frame); }, []);
  function select(accountId: string) { setActiveAccount(accountId); setActiveId(accountId); setMessage("Active profile changed. Watch history and recommendations are now scoped to this profile."); }
  function create(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const form = event.currentTarget; try { const account = createLocalAccount(String(new FormData(form).get("name") || "")); setAccounts(getAccounts()); select(account.id); form.reset(); } catch (error) { setMessage(error instanceof Error ? error.message : "Profile could not be created."); } }
  return <div className={styles.accountPanel}><div className={styles.accountList}>{accounts.map((account) => <button type="button" key={account.id} aria-pressed={account.id === activeId} onClick={() => select(account.id)}><span>{account.displayName.slice(0, 1).toUpperCase()}</span><div><strong>{account.displayName}</strong><small>{account.role === "owner" ? "Owner profile" : "Member profile"}</small></div>{account.id === activeId ? <b>Active</b> : null}</button>)}</div><form onSubmit={create}><label htmlFor="profile-name">Add a local profile</label><div><input id="profile-name" name="name" maxLength={60} placeholder="Profile name" required /><button type="submit">Add profile</button></div></form><p>{message || "Each profile has independent watch history, progress, and recommendations on this device."}</p></div>;
}
