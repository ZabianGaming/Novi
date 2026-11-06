"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { capturePairingCode, normalizePairingCode, rememberPairingCode } from "./code";
import styles from "./screen.module.css";

interface User { id: string; displayName: string; email: string; }
interface Pairing { state: string; label?: string; target?: string; expiresAt?: string; }
export function ConnectTv({ enabled, user }: { enabled: boolean; user: User | null }) {
  const [code, setCode] = useState(""), [pairing, setPairing] = useState<Pairing | null>(null);
  const [message, setMessage] = useState(""), [busy, setBusy] = useState(false), [finished, setFinished] = useState(false);
  const revision = useRef(0), controller = useRef<AbortController | null>(null), locked = useRef(false);
  const requestRef = useRef<(operation: "lookup" | "approve" | "decline", value: string) => Promise<void>>(null);
  async function request(operation: "lookup" | "approve" | "decline", value: string) {
    const normalized = normalizePairingCode(value);
    if (!enabled || !user || locked.current) return;
    if (!normalized) { setMessage("Enter the eight-character code shown on your TV."); return; }
    locked.current = true; setBusy(true); setMessage("");
    rememberPairingCode(window, normalized);
    const current = ++revision.current;
    controller.current?.abort(); controller.current = new AbortController();
    const timeout = setTimeout(() => controller.current?.abort(), 18000);
    try {
      const response = await fetch("/api/v1/auth/tv-pairing/" + operation, {
        method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", signal: controller.current.signal,
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: normalized, accountId: user.id, confirm: operation === "approve" }),
      });
      const data = await response.json() as Pairing & { code?: string };
      if (current !== revision.current) return;
      if (!response.ok) {
        if (response.status === 401) setMessage("Sign in again before connecting your TV.");
        else if (data.code === "pairing_account_changed") setMessage("Your account changed in another tab. Reload this page to confirm the account.");
        else if (response.status === 429) setMessage("Too many attempts. Wait a few minutes, then try again.");
        else setMessage("Could not connect to Novi. Try again shortly.");
        setPairing(null); return;
      }
      if (data.state === "pending" && operation === "lookup") { setPairing(data); setCode(normalized); }
      else if (data.state === "approved") {
        setPairing(data); setFinished(true); rememberPairingCode(window, "");
        setMessage("TV approved. Return to your TV to finish signing in.");
      } else if (data.state === "cancelled") {
        setPairing(null); setFinished(true); rememberPairingCode(window, "");
        setMessage("TV sign-in cancelled. This code can no longer be used.");
      } else { setPairing(null); setMessage("This code expired or is no longer available. Get a new code on your TV."); }
    } catch {
      if (current === revision.current) { setPairing(null); setMessage("Novi could not be reached. Check your connection and try again."); }
    } finally {
      clearTimeout(timeout);
      if (current === revision.current) { locked.current = false; setBusy(false); }
    }
  }
  useEffect(() => { requestRef.current = request; });
  useEffect(() => {
    let disposed = false;
    // Capture browser-only input after hydration; it never enters a server URL.
    Promise.resolve().then(() => {
      if (disposed) return;
      const captured = capturePairingCode(window); setCode(captured);
      if (captured) void requestRef.current?.("lookup", captured);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- This is a request counter, not a DOM-node ref.
    return () => { disposed = true; revision.current++; locked.current = false; controller.current?.abort(); };
  }, []);
  useEffect(() => {
    if (!pairing?.expiresAt || finished) return;
    const timeout = setTimeout(() => { setPairing(null); setMessage("This code expired. Get a new code on your TV."); }, Math.max(0, Date.parse(pairing.expiresAt) - Date.now()));
    return () => clearTimeout(timeout);
  }, [pairing, finished]);
  function submit(event: FormEvent) { event.preventDefault(); void request("lookup", code); }
  function prepareSignIn() { rememberPairingCode(window, normalizePairingCode(code)); }
  return <main className={styles.page}><section className={styles.content}>
    <h1>Connect your TV</h1>
    {!enabled ? <><p>Phone sign-in is not available yet. Use your email and password on the TV.</p><Link href="/" prefetch={false}>Open Novi</Link></> : <>
      {!finished && <p>Check that the code below matches the one shown on your TV.</p>}
      {!finished && <form onSubmit={submit}>
        <label htmlFor="pairing-code">TV sign-in code</label>
        <input id="pairing-code" value={code} maxLength={12} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="ABCD-EFGH" disabled={busy} onChange={event => { setCode(event.target.value.toUpperCase()); setPairing(null); setMessage(""); }} />
        {user ? <button type="submit" disabled={busy}>{busy && !pairing ? "Checking…" : "Check code"}</button> : <a className={styles.action} href="/login?returnTo=%2Ftv%2Fconnect" onClick={prepareSignIn}>Sign in to continue</a>}
      </form>}
      {user && !finished && <p className={styles.account}>Signed in as {user.displayName}<br/><span>{user.email}</span></p>}
      {pairing?.state === "pending" && !finished && <div className={styles.confirm}>
        <h2>{pairing.label || "Your TV"}</h2><p>{pairing.target === "ipk" ? "Novi TV app" : "Novi TV browser"}</p>
        <strong className={styles.code}>{normalizePairingCode(code)}</strong>
        <p>Only continue if you requested this code on your TV.</p>
        <div className={styles.actions}><button disabled={busy} onClick={() => void request("approve", code)}>{busy ? "Working…" : "Connect TV"}</button><button className={styles.secondary} disabled={busy} onClick={() => void request("decline", code)}>Cancel</button></div>
      </div>}
      {message && <p role="status" className={styles.message}>{message}</p>}
      {!user && !finished && <p>After signing in, your code will be restored in this browser. You can also enter the code from your TV.</p>}
      {finished ? <Link href="/" prefetch={false}>Open Novi</Link> : <a href="/login?returnTo=%2Ftv%2Fconnect" onClick={prepareSignIn}>{user ? "Use a different account" : "Sign in"}</a>}
    </>}
  </section></main>;
}
