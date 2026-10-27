"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import styles from "./settings.module.css";

interface Setting { key: string; label: string; group: string; description: string; secret: boolean; placeholder?: string; value: string; configured: boolean; source: "settings" | "environment" | "default" }

export function RuntimeSettings() {
  const [settings, setSettings] = useState<Setting[]>([]);
  const [clear, setClear] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState("Loading connections and API keys…");
  async function refresh() {
    setLoading(true);
    try { const response = await fetch("/api/v1/settings/runtime", { cache: "no-store" }); const payload = await response.json() as { settings?: Setting[]; detail?: string }; if (!response.ok) throw new Error(payload.detail); setSettings(payload.settings ?? []); setClear([]); setMessage(""); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Connections & API Keys is unavailable."); }
    finally { setLoading(false); }
  }
  useEffect(() => { const frame = requestAnimationFrame(() => void refresh()); return () => cancelAnimationFrame(frame); }, []);
  const groups = useMemo(() => [...new Set(settings.map((setting) => setting.group))], [settings]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setMessage("Encrypting and saving setup…");
    const form = new FormData(event.currentTarget); const values = Object.fromEntries(settings.map(({ key }) => [key, String(form.get(key) || "")]));
    try { const response = await fetch("/api/v1/settings/runtime", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ values, clear }) }); const payload = await response.json() as { settings?: Setting[]; detail?: string }; if (!response.ok) throw new Error(payload.detail); setSettings(payload.settings ?? []); setClear([]); setRevision((value) => value + 1); setMessage("Connections & API Keys saved. New web requests will use these values immediately."); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Connections & API Keys could not be saved."); }
    finally { setSaving(false); }
  }
  return <form className={styles.runtimePanel} onSubmit={save} aria-busy={loading || saving}>
    <div className={styles.runtimeNotice}><span>Bootstrap</span><div><strong>Two machine-level values stay outside this screen</strong><p><code>NOVI_CONFIG_ENCRYPTION_KEY</code> protects saved credentials, and <code>NOVI_MEDIA_WORKER_TOKEN</code> authenticates the separate library worker. The Windows installer creates both automatically.</p></div></div>
    {groups.map((group) => <fieldset className={styles.runtimeGroup} key={group} disabled={loading || saving}><legend>{group}</legend>{settings.filter((setting) => setting.group === group).map((setting) => { const marked = clear.includes(setting.key); const email = setting.key === "NOVI_OWNER_EMAIL" || setting.key === "OPENLIBRARY_CONTACT_EMAIL"; const savedSecret = setting.secret && setting.configured && !marked; return <label className={styles.runtimeField} key={`${setting.key}:${revision}`}><span><strong>{setting.label}</strong><small>{setting.description}</small></span><div><input name={setting.key} type={setting.secret ? "password" : email ? "email" : "text"} defaultValue={setting.secret ? "" : setting.value} placeholder={savedSecret ? "••••••••••••" : setting.placeholder || "Not configured"} data-credential-saved={savedSecret ? "" : undefined} aria-describedby={savedSecret ? "runtime-credential-help" : undefined} autoComplete="off" /><button type="button" className={marked ? styles.restoreSetting : styles.clearSetting} onClick={() => setClear((current) => marked ? current.filter((key) => key !== setting.key) : [...current, setting.key])}>{marked ? "Keep" : "Clear"}</button></div><em className={marked ? styles.pendingClear : setting.configured ? styles.settingReady : styles.settingMissing}>{marked ? "Will revert to machine environment" : setting.configured ? setting.source === "settings" ? "Saved in Novi" : "From environment" : "Not configured"}</em></label>; })}</fieldset>)}
    <div className={styles.runtimeActions}><p id="runtime-credential-help" aria-live="polite">{message || "Dots mean a credential is configured. Enter a replacement to update it; leave blank to keep it. Saved secrets are never returned to this page."}</p><button type="submit" disabled={loading || saving}>{saving ? "Saving…" : "Save connections and API keys"}</button></div>
  </form>;
}
