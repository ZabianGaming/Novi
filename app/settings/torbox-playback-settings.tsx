"use client";
import { useDeploymentCapabilities } from "../deployment-capabilities";

import { useEffect, useState, type FormEvent } from "react";
import styles from "./settings.module.css";

export function TorBoxPlaybackSettings() {
  const { noviDelivery } = useDeploymentCapabilities();
  const [enabled, setEnabled] = useState(true);
  const [saved, setSaved] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/v1/admin/torbox/settings", { cache:"no-store", signal:controller.signal }).then(async response => {
      const payload = await response.json() as {settings?:{directStreamingEnabled?:boolean};detail?:string};
      if (!response.ok || typeof payload.settings?.directStreamingEnabled !== "boolean") throw new Error(payload.detail || "TorBox playback settings could not be loaded.");
      if (controller.signal.aborted) return;
      setEnabled(payload.settings.directStreamingEnabled); setSaved(payload.settings.directStreamingEnabled); setLoaded(true);
    }).catch(error => { if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "TorBox playback settings could not be loaded."); });
    return () => controller.abort();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!loaded || saving || enabled === saved) return;
    setSaving(true); setMessage(null);
    try {
      const response = await fetch("/api/v1/admin/torbox/settings", { method:"PUT", headers:{"content-type":"application/json"}, body:JSON.stringify({directStreamingEnabled:enabled}) });
      const payload = await response.json() as {settings?:{directStreamingEnabled?:boolean};detail?:string};
      if (!response.ok || typeof payload.settings?.directStreamingEnabled !== "boolean") throw new Error(payload.detail || "TorBox playback settings could not be saved.");
      setEnabled(payload.settings.directStreamingEnabled); setSaved(payload.settings.directStreamingEnabled);
      setMessage(payload.settings.directStreamingEnabled ? "Saved. New TorBox playback sessions stream directly to viewers." : "Saved. New TorBox playback sessions stream through Novi.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "TorBox playback settings could not be saved."); }
    finally { setSaving(false); }
  }

  return <form className={styles.torboxPlayback} onSubmit={save} aria-label="TorBox playback delivery" aria-busy={!loaded || saving}>
    <div className={styles.torboxDeliveryRow}>
      <div><div className={styles.torboxDeliveryLabel}><label htmlFor="torbox-direct-streaming">Enable TorBox direct streaming</label><button type="button" className={styles.torboxInfoButton} aria-label="About TorBox direct streaming" aria-expanded={showInfo} aria-controls="torbox-direct-info" onClick={() => setShowInfo(value => !value)}><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7v1" /></svg></button></div><p id="torbox-direct-description">Send media directly from TorBox to each viewer. Direct delivery is required in cloud mode.</p></div>
      <input id="torbox-direct-streaming" type="checkbox" role="switch" className={styles.torboxSwitch} checked={enabled} disabled={!noviDelivery || !loaded || saving} aria-describedby="torbox-direct-description" onChange={event => { setEnabled(event.target.checked); setMessage(null); }} />
    </div>
    <div id="torbox-direct-info" hidden={!showInfo} className={styles.torboxDeliveryInfo}><p><strong>Enabled:</strong> TorBox sends video to the viewer’s device. Novi manages playback and watch progress while the device checks playback compatibility. This avoids ongoing video traffic through Novi and reduces cloud bandwidth costs. Unsupported-format errors trigger a bounded search for another direct copy.</p><p><strong>Disabled:</strong> Novi receives the TorBox media and streams it to the viewer, converting it when needed. This uses Novi’s bandwidth and processing capacity and can be useful with a local server.</p><p>If TorBox includes your account API key in a direct link, viewers can see it. Novi’s existing credential-sharing policy still applies.</p><p>This server-wide setting applies to new playback sessions. Current streams continue until playback is restarted. Local files and downloads keep their existing delivery paths.</p></div>
    <div className={styles.torboxDeliveryActions}><button type="submit" disabled={!loaded || saving || enabled === saved}>{saving ? "Saving…" : "Save"}</button>{loaded && enabled !== saved ? <span>Unsaved changes</span> : null}</div>
    {message ? <p className={styles.torboxDeliveryMessage} role="status">{message}</p> : null}
  </form>;
}
