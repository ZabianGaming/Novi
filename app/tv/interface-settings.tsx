"use client";
import { useRef, useState } from "react";
import { createBrowserClient } from "@supabase/ssr";
import { TvButton, TvDialog, TvStatus } from "./controls";
import { TvSecondaryNavigation } from "./secondary-navigation";
import { fullSiteDestinations } from "./secondary-model";
import foundation from "./foundation.module.css";
import styles from "./secondary.module.css";

export function TvSettingsActions() {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(""), [confirm,setConfirm] = useState(false);
  const lock = useRef(false);
  async function signOut() {
    if (lock.current) return; lock.current=true;setBusy(true);setMessage("");
    try {
      const response = await fetch("/api/v1/auth/config", { cache: "no-store" });
      if (!response.ok) throw new Error("Sign-out is unavailable. Try again.");
      const config = await response.json() as { url?: string; publishableKey?: string };
      if (!config.url || !config.publishableKey) throw new Error("Sign-out is unavailable. Try again.");
      const { error } = await createBrowserClient(config.url, config.publishableKey).auth.signOut({ scope: "local" });
      if (error) throw error;
      window.location.replace("/login?returnTo=%2Ftv");
    } catch { setMessage("Could not sign out. Check your connection and try again."); lock.current=false;setBusy(false);setConfirm(false); }
  }
  return <><div className={styles.actions} data-tv-region="settings-account"><TvButton icon="forward" data-tv-key="refresh" data-tv-entry="" onClick={() => window.location.reload()}>Refresh app</TvButton><TvButton icon="close" data-tv-key="sign-out" onClick={()=>setConfirm(true)}>Sign out</TvButton></div>{message ? <TvStatus error>{message}</TvStatus> : null}{confirm ? <TvDialog initialFocus="close" title="Sign out of this TV?" onClose={()=>{if(!lock.current)setConfirm(false);}}><p>You’ll need your Novi email and password to sign in again. Other devices stay signed in.</p><TvButton primary icon="close" aria-disabled={busy} aria-busy={busy} onClick={()=>void signOut()}>{busy ? "Signing out…" : "Sign out of this TV"}</TvButton></TvDialog> : null}</>;
}

export function TvSettingsScreen({owner,displayName}: {owner:string;displayName:string}) {
  return <TvSecondaryNavigation owner={owner} identity="settings"><div className={styles.screen}><h1>Settings</h1>
    <section className={styles.section}><h2>Account and updates</h2><p>Signed in as {displayName}. Reopen Novi or refresh to load the latest TV interface.</p><TvSettingsActions /></section>
    <section className={styles.section}><h2>Remote and playback</h2><p>Use arrows to move and OK to select. Back closes a menu before returning. In playback, Back hides the controls before exiting; Home leaves Novi and pauses playback.</p><p>Your TV remote controls volume. Audio and captions depend on the playing stream.</p></section>
    <section className={styles.section}><h2>Help and connection</h2><p>If titles or playback fail, check the TV’s internet connection, then refresh. If the problem continues, contact the person who runs your Novi server.</p><p>LG Developer Mode renewal is managed in the TV’s Developer Mode app, separately from Novi interface updates.</p><div data-tv-region="settings-support"><a className={foundation.button} data-tv-key="account" href={fullSiteDestinations.account}>Account settings · Full website</a></div>
      <details><summary>Development tools</summary><div><p>Test layout and remote controls with sample content. The design preview starts no real stream and changes no library data.</p><div data-tv-region="settings-development"><a className={foundation.button} data-tv-key="design" href="/tv/design">Open TV design preview</a></div></div></details>
    </section>
  </div></TvSecondaryNavigation>;
}
