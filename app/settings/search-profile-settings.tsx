"use client";

import { useEffect, useState } from "react";
import type { SearchProfile } from "@/modules/profiles/search-profiles";
import styles from "./settings.module.css";


export function SearchProfileSettings() {
  const [profiles, setProfiles] = useState<SearchProfile[]>([]);
  const [message, setMessage] = useState("");
  useEffect(() => { void load(); async function load() { const response = await fetch("/api/v1/profiles/search", { cache: "no-store" }); if (!response.ok) return; const payload = await response.json() as { profiles?: SearchProfile[] }; setProfiles(payload.profiles ?? []); } }, []);
  async function save(profile: SearchProfile) { const response = await fetch("/api/v1/profiles/search", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ profileId: profile.id, quality: profile.quality, efficientSize: profile.efficientSize }) }); const payload = await response.json() as { profile?: SearchProfile; detail?: string }; setMessage(response.ok ? `${profile.name} profile saved.` : payload.detail || "Profile could not be saved."); if (payload.profile) setProfiles((items) => items.map((item) => item.id === payload.profile!.id ? payload.profile! : item)); }
  function change(profileId: string, field: "quality" | "efficientSize", value: number) { setProfiles((items) => items.map((profile) => profile.id === profileId ? { ...profile, [field]: value } : profile)); }
  return <div className={styles.profilePanel}>
    <div className={styles.profileGrid}>{profiles.map((profile) => <article className={styles.profileCard} key={profile.id}><div className={styles.profileTitle}><div><strong>{profile.name}</strong></div><button type="button" onClick={() => void save(profile)}>Save</button></div>
      <Slider label="Quality weight" value={profile.quality} onChange={(value) => change(profile.id, "quality", value)} stops={["Ignore", "Low", "Moderate", "High", "Strong"]} />
      <Slider label="Size weight" value={profile.efficientSize} onChange={(value) => change(profile.id, "efficientSize", value)} stops={["Ignore", "Low", "Moderate", "High", "Strong"]} />
    </article>)}</div>
    <p className={styles.profileNote}>Users select one of these profiles in User Settings. Changes apply to everyone using that profile on their next playback selection. Quality favors higher-resolution releases; size favors copies near the user’s target size. Cached compatible copies always take priority.</p>
    {message ? <p className={styles.profileMessage} role="status">{message}</p> : null}
  </div>;
}

function Slider({ label, value, onChange, stops }: { label: string; value: number; onChange: (value: number) => void; stops: string[] }) { return <label className={styles.profileSlider}><span><strong>{label}</strong><b>{value}</b></span><input type="range" min="0" max="100" step="5" value={value} onChange={(event) => onChange(Number(event.target.value))} /><i>{stops.map((stop) => <small key={stop}>{stop}</small>)}</i></label>; }
