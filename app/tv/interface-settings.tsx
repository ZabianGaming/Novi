"use client";
import { useState } from "react";
import { createBrowserClient } from "@supabase/ssr";
import styles from "./interface.module.css";

export function TvSettingsActions() {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  async function signOut() {
    if (busy) return; setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/v1/auth/config", { cache: "no-store" });
      if (!response.ok) throw new Error("Sign-out is unavailable. Try again.");
      const config = await response.json() as { url?: string; publishableKey?: string };
      if (!config.url || !config.publishableKey) throw new Error("Sign-out is unavailable. Try again.");
      const { error } = await createBrowserClient(config.url, config.publishableKey).auth.signOut({ scope: "local" });
      if (error) throw error;
      window.location.replace("/login?returnTo=%2Ftv");
    } catch { setMessage("Could not sign out. Check your connection and try again."); setBusy(false); }
  }
  return <><div className={styles.buttons}><button type="button" onClick={() => window.location.reload()}>Refresh app</button><button type="button" disabled={busy} onClick={() => void signOut()}>{busy ? "Signing out…" : "Sign out"}</button></div>{message ? <p role="alert">{message}</p> : null}</>;
}
