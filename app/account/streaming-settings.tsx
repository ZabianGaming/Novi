"use client";
import { useState, type FormEvent } from "react";
import { STREAMING_PRESETS, normalizeStreamingProfile, type StreamingProfile } from "@/modules/profiles/streaming-profile";
import styles from "./account.module.css";

export function StreamingSettings({ initial }: { initial: StreamingProfile }) {
  const [profile, setProfile] = useState(()=>normalizeStreamingProfile(initial)); const [saved, setSaved] = useState(()=>normalizeStreamingProfile(initial));
  const [working, setWorking] = useState(false); const [message, setMessage] = useState(""); const [error, setError] = useState(false);
  const dirty = profile.preset !== saved.preset || profile.gbPerHour !== saved.gbPerHour ||
    profile.hdrPreference !== saved.hdrPreference || profile.releaseLanguage !== saved.releaseLanguage;
  async function save(event: FormEvent) {
    event.preventDefault(); setWorking(true); setMessage(""); setError(false);
    try {
      const response = await fetch("/api/v1/profiles/streaming", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(profile) });
      const result = await response.json() as { profile?: StreamingProfile; detail?: string };
      if (!response.ok || !result.profile) throw new Error(result.detail || "Could not save your profile.");
      setSaved(result.profile); setMessage("Streaming profile saved.");
    } catch (failure) { setError(true); setMessage(failure instanceof Error ? failure.message : "Could not save your profile."); }
    finally { setWorking(false); }
  }
  return <section id="streaming-settings" className={styles.streaming}><h2>Streaming profile</h2><p>Cached compatible releases come first. Your preferences choose between available copies without requiring HDR conversion.</p><form onSubmit={event => void save(event)}>
    <label htmlFor="streaming-quality">Preferred quality<select id="streaming-quality" value={profile.preset} disabled={working} onChange={event => { const preset = STREAMING_PRESETS.find(item => item.id === event.target.value)!; setProfile({ ...profile, preset: preset.id, gbPerHour: preset.gbPerHour }); setMessage(""); }}>{STREAMING_PRESETS.map(preset => <option key={preset.id} value={preset.id}>{preset.name}{preset.id === "balanced" ? " (default)" : ""}</option>)}</select></label>
    <small className={styles.streamingHint}>Uses the quality and size weights configured in System Settings → Playback quality.</small>
    <label htmlFor="streaming-language">Release language<select id="streaming-language" aria-describedby="streaming-language-help" value={profile.releaseLanguage} disabled={working} onChange={event => { setProfile({ ...profile, releaseLanguage: event.target.value === "any" ? "any" : "english" }); setMessage(""); }}><option value="english">English only (default)</option><option value="any">Any language</option></select></label>
    <small id="streaming-language-help" className={styles.streamingHint}>English only skips releases tagged with non-English audio. Untagged releases can still be selected.</small>
    <details className={styles.streamingAdvanced}><summary>Advanced</summary><div className={styles.streamingAdvancedFields}>
    <div><label htmlFor="streaming-size">Target size (GB per hour)<input id="streaming-size" aria-describedby="streaming-size-help" type="number" min="0.25" max="10" step="0.05" required value={Number.isFinite(profile.gbPerHour) ? profile.gbPerHour : ""} disabled={working} onChange={event => { setProfile({ ...profile, gbPerHour: event.target.valueAsNumber }); setMessage(""); }} /></label><small id="streaming-size-help" className={styles.streamingHint}>A 3-hour movie at {Number.isFinite(profile.gbPerHour) ? profile.gbPerHour : 1} GB/hour targets about {Number.isFinite(profile.gbPerHour) ? Number((profile.gbPerHour * 3).toFixed(2)) : 3} GB. Larger cached files are allowed.</small></div>
    <div><label htmlFor="streaming-hdr">Dynamic range<select id="streaming-hdr" value={profile.hdrPreference ?? "auto"} disabled={working} aria-describedby="streaming-hdr-help" onChange={event => { setProfile({ ...profile, hdrPreference: event.target.value as "auto" | "sdr" | "hdr" }); setMessage(""); }}><option value="auto">Auto (device-aware)</option><option value="sdr">Prefer SDR</option><option value="hdr">Prefer HDR</option></select></label><small id="streaming-hdr-help" className={styles.streamingHint}>Auto prefers supported HDR on HDR-capable screens and SDR elsewhere. Prefer HDR falls back to SDR when needed. Cached compatible copies win over uncached preferred formats; other codec or audio conversions may still be needed.</small></div>
    </div></details>
    <div className={styles.streamingActions}><button type="submit" disabled={working || !dirty}>{working ? "Saving…" : "Save profile"}</button>{dirty ? <button type="button" disabled={working} onClick={() => { setProfile(saved); setMessage(""); }}>Discard changes</button> : null}<span role={error ? "alert" : "status"}>{message || (dirty ? "Unsaved changes" : "")}</span></div>
  </form></section>;
}
