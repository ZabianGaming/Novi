"use client";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { announceProfileUpdate } from "@/modules/accounts/profile-events";
import styles from "./account.module.css";

export function DisplayNameSettings({ userId, initialName }: { userId: string; initialName: string }) {
  const router = useRouter();
  const [name, setName] = useState(initialName), [saved, setSaved] = useState(initialName);
  const [working, setWorking] = useState(false), [message, setMessage] = useState(""), [error, setError] = useState(false);
  const dirty = name.trim() !== saved;
  async function save(event: FormEvent) {
    event.preventDefault(); if (working) return;
    setWorking(true); setMessage(""); setError(false);
    try {
      const response = await fetch("/api/v1/profiles/display-name", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: name, expectedUserId: userId }) });
      const result = await response.json() as { userId?: string; displayName?: string; detail?: string };
      if (!response.ok || !result.displayName || result.userId !== userId) throw new Error(result.detail || "Your display name could not be saved.");
      setName(result.displayName); setSaved(result.displayName); setMessage("Display name saved.");
      announceProfileUpdate(userId, result.displayName); router.refresh();
    } catch (failure) { setError(true); setMessage(failure instanceof Error ? failure.message : "Your display name could not be saved."); }
    finally { setWorking(false); }
  }
  return <section id="display-name" className={styles.streaming}><h2>Display name</h2><p>Choose the name shown on your profile and in the navbar. Your sign-in email stays the same.</p><form onSubmit={event => void save(event)}>
    <label htmlFor="display-name-input">Display name<input id="display-name-input" autoComplete="nickname" required maxLength={60} value={name} disabled={working} onChange={event => { setName(event.target.value); setMessage(""); setError(false); }} /></label>
    <div className={styles.streamingActions}><button type="submit" disabled={working || !dirty || !name.trim()}>{working ? "Saving…" : "Save display name"}</button>{dirty ? <button type="button" disabled={working} onClick={() => { setName(saved); setMessage(""); setError(false); }}>Discard changes</button> : null}<span role={error ? "alert" : "status"}>{message || (dirty ? "Unsaved changes" : "")}</span></div>
  </form></section>;
}
