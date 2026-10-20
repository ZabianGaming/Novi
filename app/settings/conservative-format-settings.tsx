"use client";
import { useEffect, useState } from "react";
import styles from "./settings.module.css";

export function ConservativeFormatSettings() {
  const [enabled, setEnabled] = useState(true);
  const [saved, setSaved] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/v1/admin/playback/settings", { cache: "no-store", signal: controller.signal }).then(async response => {
      const value = await response.json() as { settings?: { preferConservativeFormats?: boolean } };
      if (controller.signal.aborted) return;
      if (!response.ok || typeof value?.settings?.preferConservativeFormats !== "boolean") throw new Error("Could not load the format preference.");
      setEnabled(value.settings.preferConservativeFormats); setSaved(value.settings.preferConservativeFormats); setLoaded(true); setMessage("");
    }).catch(() => { if (!controller.signal.aborted) setMessage("Could not load the format preference. Retry to make changes."); });
    return () => controller.abort();
  }, [attempt]);
  async function save() {
    if (!loaded || saving || enabled === saved) return;
    setSaving(true); setMessage("");
    try {
      const response = await fetch("/api/v1/admin/playback/settings", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ preferConservativeFormats: enabled }) });
      const value = await response.json() as { settings?: { preferConservativeFormats?: boolean } };
      if (!response.ok || typeof value?.settings?.preferConservativeFormats !== "boolean") throw new Error("Could not save the format preference. Try again.");
      setSaved(value.settings.preferConservativeFormats); setEnabled(value.settings.preferConservativeFormats); setMessage("Saved. Applies to new source selections.");
    } catch { setMessage("Could not save the format preference. Your changes are still unsaved."); }
    finally { setSaving(false); }
  }
  return <div className={`${styles.torboxPlayback} ${styles.formatPreference}`}>
    <div className={styles.torboxDeliveryRow}><div><label htmlFor="conservative-video-formats">Prefer more conservative video formats</label><p id="conservative-video-description">Favor broadly compatible H.264/SDR formats to reduce playback failures and conversion needs. Turn off to prioritize your quality and size preferences. Release labels are hints; direct playback is checked by your device.</p></div><input id="conservative-video-formats" className={styles.torboxSwitch} type="checkbox" role="switch" checked={enabled} disabled={!loaded || saving} aria-describedby="conservative-video-description" onChange={event => { setEnabled(event.target.checked); setMessage(""); }} /></div>
    <div className={styles.torboxDeliveryActions}><button type="button" disabled={!loaded || saving || enabled === saved} onClick={() => void save()}>{saving ? "Saving…" : "Save format preference"}</button>{loaded && enabled !== saved ? <><button type="button" disabled={saving} onClick={() => { setEnabled(saved); setMessage(""); }}>Discard</button><span>Unsaved changes</span></> : null}{!loaded && message ? <button type="button" onClick={() => setAttempt(value => value + 1)}>Retry</button> : null}</div>
    <p className={styles.torboxDeliveryMessage} role="status">{message || (!loaded ? "Loading format preference…" : "")}</p>
  </div>;
}
