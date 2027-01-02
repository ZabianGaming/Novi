"use client";
import { useRef, useState } from "react";
import { STREAMING_PRESETS, normalizeStreamingProfile, validStreamingProfile, type StreamingProfile } from "@/modules/profiles/streaming-profile";
import styles from "./user-settings.module.css";

export function StreamingSettings({ initial }: { initial: StreamingProfile }) {
  const [profile, setProfile] = useState(() => normalizeStreamingProfile(initial));
  const [working, setWorking] = useState(false), [message, setMessage] = useState(""), [error, setError] = useState(false);
  const busy = useRef(false);
  async function save(next: StreamingProfile) {
    if (busy.current) return;
    const preset = STREAMING_PRESETS.find(item => item.id === next.preset)!;
    const value = normalizeStreamingProfile({ ...next, gbPerHour: preset.gbPerHour });
    busy.current = true; setProfile(value); setWorking(true); setMessage("Saving…"); setError(false);
    try {
      const response = await fetch("/api/v1/profiles/streaming", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
      const result = await response.json() as { profile?: StreamingProfile; detail?: string };
      if (!response.ok || !validStreamingProfile(result.profile)) throw new Error(result.detail || "Could not save your profile.");
      setProfile(normalizeStreamingProfile(result.profile)); setMessage("Streaming preferences saved.");
    } catch (failure) { setError(true); setMessage(failure instanceof Error ? failure.message : "Could not save your profile."); }
    finally { busy.current = false; setWorking(false); }
  }
  return <section id="streaming-settings" className={styles.section} aria-labelledby="streaming-heading"><h2 id="streaming-heading">Streaming profile</h2><p>Choose how Novi selects available releases. Changes save automatically.</p>
    <div className={styles.rows}>
      <div className={styles.row}><div className={styles.copy}><label htmlFor="streaming-quality">Preferred quality</label><p id="streaming-quality-help">Uses the quality and size weights configured in System Settings → Playback quality.</p></div><div className={styles.control}><select id="streaming-quality" aria-describedby="streaming-quality-help" value={profile.preset} disabled={working} onChange={event => void save({ ...profile, preset: event.target.value as StreamingProfile["preset"] })}>{STREAMING_PRESETS.map(preset => <option key={preset.id} value={preset.id}>{preset.name}{preset.id === "balanced" ? " (default)" : ""}</option>)}</select></div></div>
      <div className={styles.row}><div className={styles.copy}><label htmlFor="streaming-language">Release language</label><p id="streaming-language-help">English only skips releases tagged with non-English audio and plays the English track when a copy has several. Copies labelled only MULTI or DUAL are used last.</p></div><div className={styles.control}><select id="streaming-language" aria-describedby="streaming-language-help" value={profile.releaseLanguage} disabled={working} onChange={event => void save({ ...profile, releaseLanguage: event.target.value === "any" ? "any" : "english" })}><option value="english">English only (default)</option><option value="any">Any language</option></select></div></div>
      <div className={styles.row}><div className={styles.copy}><label htmlFor="streaming-hdr">Dynamic range</label><p id="streaming-hdr-help">Auto uses device support. Prefer HDR falls back to SDR when needed. Cached compatible copies take priority; other codec or audio conversions may still be needed.</p></div><div className={styles.control}><select id="streaming-hdr" aria-describedby="streaming-hdr-help" value={profile.hdrPreference} disabled={working} onChange={event => void save({ ...profile, hdrPreference: event.target.value as "auto" | "sdr" | "hdr" })}><option value="auto">Auto (device-aware)</option><option value="sdr">Prefer SDR</option><option value="hdr">Prefer HDR</option></select></div></div>
    </div>
    <div className={styles.feedback}><span role={error ? "alert" : "status"}>{message}</span>{error ? <button type="button" disabled={working} onClick={() => void save(profile)}>Retry saving streaming preferences</button> : null}</div>
  </section>;
}
