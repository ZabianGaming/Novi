"use client";

import { useEffect, useState } from "react";
import type { SearchProfile } from "@/modules/profiles/search-profiles";
import styles from "./settings.module.css";

interface UserOption { id: string; displayName: string; email: string; role: string }
interface Assignment { userId: string; profileId: string }

export function SearchProfileSettings() {
  const [profiles, setProfiles] = useState<SearchProfile[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [message, setMessage] = useState("Profiles guide ranking without excluding an otherwise valid release.");
  useEffect(() => { void load(); async function load() { const response = await fetch("/api/v1/profiles/search", { cache: "no-store" }); if (!response.ok) return; const payload = await response.json() as { profiles?: SearchProfile[]; users?: UserOption[]; assignments?: Assignment[] }; setProfiles(payload.profiles ?? []); setUsers(payload.users ?? []); setAssignments(payload.assignments ?? []); } }, []);
  async function save(profile: SearchProfile) { const response = await fetch("/api/v1/profiles/search", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ profileId: profile.id, quality: profile.quality, efficientSize: profile.efficientSize }) }); const payload = await response.json() as { profile?: SearchProfile; detail?: string }; setMessage(response.ok ? `${profile.name} profile saved.` : payload.detail || "Profile could not be saved."); if (payload.profile) setProfiles((items) => items.map((item) => item.id === payload.profile!.id ? payload.profile! : item)); }
  async function assign(userId: string, profileId: string) { const response = await fetch("/api/v1/profiles/search", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId, profileId }) }); const payload = await response.json() as { detail?: string }; setMessage(response.ok ? "Default Watch Now profile updated." : payload.detail || "Profile assignment failed."); if (response.ok) setAssignments((items) => [{ userId, profileId }, ...items.filter((item) => item.userId !== userId)]); }
  function change(profileId: string, field: "quality" | "efficientSize", value: number) { setProfiles((items) => items.map((profile) => profile.id === profileId ? { ...profile, [field]: value } : profile)); }
  return <div className={styles.profilePanel}>
    <div className={styles.profileGrid}>{profiles.map((profile) => <article className={styles.profileCard} key={profile.id}><div className={styles.profileTitle}><div><strong>{profile.name}</strong><small>Version {profile.version}</small></div><button type="button" onClick={() => void save(profile)}>Save</button></div>
      <Slider label="Quality preference" value={profile.quality} onChange={(value) => change(profile.id, "quality", value)} stops={["Any quality", "SD / 720p", "1080p", "High bitrate", "4K / remux"]} />
      <Slider label="File size preference" value={profile.efficientSize} onChange={(value) => change(profile.id, "efficientSize", value)} stops={["Any size", "Slightly smaller", "Balanced", "Compact", "Smallest practical"]} />
      <div className={styles.animeRule}><strong>Anime audio upgrade</strong><span>Dual Audio or English audio always ranks first. Japanese audio with English subtitles remains eligible immediately and is checked for a later audio upgrade when kept locally.</span></div>
      <p>These are ranking preferences. If only one viable release exists, Novi still grabs it and can replace it with a better match later.</p>
    </article>)}</div>
    {users.length ? <div className={styles.profileAssignments}><h3>Default profile by user</h3><p>Used when that person presses Watch Now and Novi needs to search.</p>{users.map((user) => <label key={user.id}><span><strong>{user.displayName}</strong><small>{user.email} · {user.role}</small></span><select value={assignments.find((item) => item.userId === user.id)?.profileId ?? "balanced"} onChange={(event) => void assign(user.id, event.target.value)}>{profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</select></label>)}</div> : null}
    <p className={styles.profileMessage} aria-live="polite">{message}</p>
  </div>;
}

function Slider({ label, value, onChange, stops }: { label: string; value: number; onChange: (value: number) => void; stops: string[] }) { return <label className={styles.profileSlider}><span><strong>{label}</strong><b>{value}</b></span><input type="range" min="0" max="100" step="5" value={value} onChange={(event) => onChange(Number(event.target.value))} /><i>{stops.map((stop) => <small key={stop}>{stop}</small>)}</i></label>; }
