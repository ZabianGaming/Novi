"use client";

import { useEffect, useState } from "react";
import type { SearchProfile } from "@/modules/profiles/search-profiles";
import styles from "./settings.module.css";
import { ConservativeFormatSettings } from "./conservative-format-settings";


export function SearchProfileSettings() {
  const [profiles, setProfiles] = useState<SearchProfile[]>([]);
  const [saved, setSaved] = useState<SearchProfile[]>([]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const dirty = profiles.some(profile => {
    const original = saved.find(item => item.id === profile.id);
    return !original || original.quality !== profile.quality || original.efficientSize !== profile.efficientSize;
  });
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await fetch("/api/v1/profiles/search", { cache: "no-store" });
        if (!response.ok) throw new Error("Could not load playback quality profiles.");
        const payload = await response.json() as { profiles: SearchProfile[] };
        if (active) { setProfiles(payload.profiles); setSaved(payload.profiles); }
      } catch { if (active) setMessage("Could not load playback quality profiles. Reload this page to try again."); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, []);
  async function save() {
    if (saving || !dirty) return;
    setSaving(true); setMessage("");
    try {
      const changes = profiles.filter(profile => {
        const original = saved.find(item => item.id === profile.id);
        return !original || original.quality !== profile.quality || original.efficientSize !== profile.efficientSize;
      });
      const response = await fetch("/api/v1/profiles/search", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ profiles: changes.map(profile => ({ profileId: profile.id, quality: profile.quality, efficientSize: profile.efficientSize })) }) });
      const payload = await response.json() as { profiles?: SearchProfile[]; detail?: string };
      if (!response.ok || !payload.profiles) throw new Error(payload.detail || "Profiles could not be saved.");
      setProfiles(payload.profiles); setSaved(payload.profiles); setMessage("Changes saved.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Profiles could not be saved. Try again."); }
    finally { setSaving(false); }
  }
  function change(profileId: string, field: "quality" | "efficientSize", value: number) {
    setMessage("");
    setProfiles(items => items.map(profile => profile.id === profileId ? { ...profile, [field]: value } : profile));
  }
  return <div className={styles.profilePanel}>
    <ConservativeFormatSettings />
    <div className={styles.profileGrid}>{profiles.map((profile) => <article className={styles.profileCard} key={profile.id}><div className={styles.profileTitle}><div><strong>{profile.name}</strong></div></div>
      <Slider label="Quality preference" value={profile.quality} onChange={(value) => change(profile.id, "quality", value)} disabled={saving} stops={["Any quality", "SD / 720p", "1080p", "High bitrate", "4K / remux"]} />
      <Slider label="File size preference" value={profile.efficientSize} onChange={(value) => change(profile.id, "efficientSize", value)} disabled={saving} stops={["Any size", "Slightly smaller", "Balanced", "Compact", "Smallest practical"]} />
    </article>)}</div>
    <p className={styles.profileNote}>Users select one of these profiles in User Settings. Changes apply to everyone using that profile on their next playback selection. The slider categories are approximate guidelines. Quality favors higher-resolution releases; size favors copies near the user’s target size. Cached compatible copies always take priority.</p>
    <div className={styles.profileActions}>
      <p className={styles.profileMessage} role="status">{message || (loading ? "Loading profiles…" : dirty ? "Unsaved changes" : "")}</p>
      <button type="button" disabled={loading || saving || !dirty} onClick={() => void save()}>{saving ? "Saving…" : "Save Changes"}</button>
    </div>
  </div>;
}

function Slider({ label, value, onChange, stops, disabled }: { label: string; value: number; onChange: (value: number) => void; stops: string[]; disabled: boolean }) { return <label className={styles.profileSlider}><span><strong>{label}</strong><b>{value}</b></span><input type="range" disabled={disabled} min="0" max="100" step="5" value={value} onChange={(event) => onChange(Number(event.target.value))} /><i>{stops.map((stop) => <small key={stop}>{stop}</small>)}</i></label>; }
