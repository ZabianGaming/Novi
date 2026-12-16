"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import styles from "./settings.module.css";
import { SecretInput } from "./secret-input";

interface Setting { key: string; label: string; group: string; description: string; secret: boolean; placeholder?: string; value: string; configured: boolean; source: "settings" | "environment" | "default" }

export function RuntimeSettings({ owner = false }: { owner?: boolean }) {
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
    const formElement = event.currentTarget; const form = new FormData(formElement);
    // A saved credential shown with the eye button is not a new value: leave it as it is.
    const values = Object.fromEntries(settings.map(({ key }) => { const field = formElement.elements.namedItem(key); return [key, field instanceof HTMLInputElement && field.dataset.revealedSaved !== undefined ? "" : String(form.get(key) || "")]; }));
    try { const response = await fetch("/api/v1/settings/runtime", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ values, clear }) }); const payload = await response.json() as { settings?: Setting[]; detail?: string }; if (!response.ok) throw new Error(payload.detail); setSettings(payload.settings ?? []); setClear([]); setRevision((value) => value + 1); setMessage("Connections & API Keys saved. New web requests will use these values immediately."); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Connections & API Keys could not be saved."); }
    finally { setSaving(false); }
  }
  async function revealSaved(key: string) {
    try { const response = await fetch("/api/v1/settings/runtime/reveal", { method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify({ key }) }); const payload = await response.json() as { value?: string; detail?: string }; if (!response.ok) throw new Error(payload.detail); return payload.value || null; }
    catch (error) { setMessage(error instanceof Error && error.message ? error.message : "That credential could not be shown."); return null; }
  }
  return <form className={styles.runtimePanel} onSubmit={save} aria-busy={loading || saving}>
    {groups.map((group) => <fieldset className={styles.runtimeGroup} key={group} disabled={loading || saving}><legend>{group}</legend>{settings.filter((setting) => setting.group === group).map((setting) => { const marked = clear.includes(setting.key); const email = setting.key === "NOVI_OWNER_EMAIL" || setting.key === "OPENLIBRARY_CONTACT_EMAIL"; const savedSecret = setting.secret && setting.configured && !marked; return <label className={styles.runtimeField} key={`${setting.key}:${revision}`}><span><strong>{setting.label}</strong><small>{setting.description}</small></span><div>{setting.secret ? <SecretInput name={setting.key} label={setting.label} reveal={savedSecret && owner ? () => revealSaved(setting.key) : undefined} defaultValue="" placeholder={savedSecret ? "••••••••••••" : setting.placeholder || "Not configured"} data-credential-saved={savedSecret ? "" : undefined} aria-describedby={savedSecret ? "runtime-credential-help" : undefined} autoComplete="off" /> : <input name={setting.key} type={email ? "email" : "text"} defaultValue={setting.value} placeholder={setting.placeholder || "Not configured"} autoComplete="off" />}<button type="button" className={marked ? styles.restoreSetting : styles.clearSetting} onClick={() => setClear((current) => marked ? current.filter((key) => key !== setting.key) : [...current, setting.key])}>{marked ? "Keep" : "Clear"}</button></div><em className={marked ? styles.pendingClear : setting.configured ? styles.settingReady : styles.settingMissing}>{marked ? "Will revert to machine environment" : setting.configured ? setting.source === "settings" ? "Saved in Novi" : "From environment" : "Not configured"}</em></label>; })}</fieldset>)}
    <div className={styles.runtimeActions}><p id="runtime-credential-help" aria-live="polite">{message || `Dots mean a credential is configured. Enter a replacement to update it; leave blank to keep it. ${owner ? "Select the eye to show a saved value." : "Only the server owner can show saved values."}`}</p><button type="submit" disabled={loading || saving}>{saving ? "Saving…" : "Save connections and API keys"}</button></div>
  </form>;
}
