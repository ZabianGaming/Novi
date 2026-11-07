"use client";
import { FormEvent, useEffect, useRef, useState } from "react";
import { createBrowserClient } from "@supabase/ssr";
import { completeNoviSignIn, NoviSignInError } from "@/modules/accounts/complete-sign-in";
import { TvButton, TvStatus } from "../tv/controls";
import { fullSiteDestinations } from "../tv/secondary-model";
import styles from "./login.module.css";
import { TvPairingPanel } from "./tv-pairing-panel";
import { pairingLoginReturnTo } from "../tv/connect/code";

export function LoginClient({ configured, url, publishableKey, returnTo, error, tv=false, pairingEnabled=false }: { configured: boolean; url: string | null; publishableKey: string | null; returnTo: string; error: string | null; tv?:boolean; pairingEnabled?:boolean }) {
  const [message, setMessage] = useState(error ? "The sign-in link could not be completed. Ask the server owner for a new invitation." : "");
  const [working, setWorking] = useState(false);
  const [pairingBusy, setPairingBusy] = useState(false), pairingGuard = useRef<(() => boolean) | null>(null);
  const [phoneSigning, setPhoneSigning] = useState(false);
  useEffect(() => {
    if (tv && (working || phoneSigning) && document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }, [tv, working, phoneSigning]);
  const [accessBlocked,setAccessBlocked]=useState(false), lock=useRef(false), formRef=useRef<HTMLFormElement>(null), helpRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(tv)(formRef.current?.querySelector<HTMLButtonElement>('button[type="submit"]') || helpRef.current?.querySelector<HTMLButtonElement>('button'))?.focus({preventScroll:true});},[tv,configured]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!url || !publishableKey || lock.current) return;
    if (pairingGuard.current && !pairingGuard.current()) return;
    lock.current=true;
    const form = new FormData(event.currentTarget);
    setWorking(true);
    setMessage("");
    setAccessBlocked(false);
    try {
      const client = createBrowserClient(url, publishableKey);
      const { error: signInError } = await client.auth.signInWithPassword({ email: String(form.get("email") || "").trim(), password: String(form.get("password") || "") });
      if (signInError) { setMessage(tv ? "Could not sign in. Check your email and password, then try again." : signInError.message); setWorking(false);lock.current=false; return; }
      await completeNoviSignIn(client);
      const destination = pairingLoginReturnTo(window, returnTo);
      if (destination !== returnTo) window.location.replace(destination);
      else window.location.assign(returnTo);
    } catch (failure) { const blocked=failure instanceof NoviSignInError && failure.status===403;setAccessBlocked(blocked);setMessage(tv && blocked ? "Confirm your email, or ask the server owner to check your account access." : failure instanceof Error ? failure.message : "Novi could not reach the sign-in service. Try again."); setWorking(false);lock.current=false; }
  }

  if(tv) return <>{(working || phoneSigning) && <div className={styles.tvSigningIn} role="status" aria-live="polite"><span className={styles.tvSpinner} aria-hidden="true"/><p>Logging in…</p></div>}<div className={styles.tvLoginColumns} hidden={working || phoneSigning}><div>{!configured ? <TvStatus error>Sign-in is unavailable because the server’s authentication setup is incomplete. Ask the server owner to restore it, then refresh this page.</TvStatus> : <form ref={formRef} className={styles.tvForm} onSubmit={submit} aria-busy={working}>
    <label>Email<input name="email" type="email" inputMode="email" autoComplete="email" required data-tv-arrow-exit="" onKeyDown={event=>{if(event.key==="Escape"){event.preventDefault();formRef.current?.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus();}}}/></label>
    <label>Password<input name="password" type="password" autoComplete="current-password" minLength={8} required data-tv-arrow-exit="" onKeyDown={event=>{if(event.key==="Escape"){event.preventDefault();formRef.current?.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus();}}}/></label>
    <div data-tv-region="login-actions"><TvButton primary type="submit" aria-disabled={working || pairingBusy} aria-busy={working || pairingBusy}>{working || pairingBusy ? "Signing in…" : "Sign in"}</TvButton></div>
    {message ? <TvStatus error>{accessBlocked ? "Account access needs attention. " : ""}{message}</TvStatus> : <p>Access is limited to accounts approved for this Novi server.</p>}
    {accessBlocked ? <p>Complete email confirmation or accept an invitation on your phone or computer. After the owner confirms access, choose Sign in again.</p> : null}
  </form>}<div ref={helpRef} className={styles.tvHelp}><TvButton icon="forward" onClick={()=>window.location.reload()}>Refresh sign-in</TvButton>{configured ? <><p>Need an account? Use the server code or invitation on your phone or computer first.</p><a href={fullSiteDestinations.join}>Create account · Full website</a></> : null}</div></div>{configured && pairingEnabled ? <TvPairingPanel paused={working} returnTo={returnTo} passwordGuard={pairingGuard} onExchangeBusy={setPairingBusy} onSignInState={setPhoneSigning}/> : null}</div></>;
  if (!configured) return <div className={styles.setup}><strong>Authentication setup required.</strong><p>Novi is locked because its Supabase configuration is incomplete. The server owner must restore SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY), and NOVI_OWNER_EMAIL in <code>.env.local</code>, then restart Novi. Existing accounts and saved content remain intact.</p></div>;
  return <><form className={styles.form} onSubmit={submit} suppressHydrationWarning><label suppressHydrationWarning>Email<input name="email" type="email" inputMode="email" autoComplete="email" required suppressHydrationWarning /></label><label suppressHydrationWarning>Password<input name="password" type="password" autoComplete="current-password" minLength={8} required suppressHydrationWarning /></label><button type="submit" disabled={working}>{working ? "Signing in..." : "Sign in"}</button><p className={message ? styles.error : undefined} aria-live="polite">{message || "Access is limited to approved Novi accounts."}</p></form><div className={styles.setup}><p>Have a server code?</p><a href="/join">Create account</a></div></>;
}
