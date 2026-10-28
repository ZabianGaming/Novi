"use client";
import { useEffect, useRef, useState } from "react";
import type { ActionTitle, EpisodeActionTarget } from "./acquisition-client";
import styles from "./playback-version-maintenance.module.css";

type Versions = { count: number; versions: Array<{hash:string; label:string; rejectedAt:string}> };
const episodeKey = (episode: EpisodeActionTarget) => `${episode.seasonNumber}:${episode.episodeNumber}`;

export function PlaybackVersionMaintenance({ title, episodes = [], defaultSeason, defaultEpisode }: { title: Pick<ActionTitle,"mediaType"|"tvdbId">; episodes?: EpisodeActionTarget[]; defaultSeason?: number; defaultEpisode?: number }) {
  const [open,setOpen] = useState(false), [selected,setSelected] = useState("");
  const [data,setData] = useState<(Versions & {scope:string})|null>(null), [loading,setLoading] = useState(false), [saving,setSaving] = useState(false);
  const [message,setMessage] = useState<string|null>(null), [revision,setRevision] = useState(0);
  const request = useRef(0), load = useRef<AbortController|null>(null);
  const episode = episodes.find(row => episodeKey(row) === selected) ?? episodes.find(row => row.seasonNumber === defaultSeason && row.episodeNumber === defaultEpisode) ?? episodes[0];
  const scopeKey = JSON.stringify({ tvdbId:title.tvdbId, mediaType:title.mediaType, ...(title.mediaType === "series" && episode ? {season:episode.seasonNumber,episode:episode.episodeNumber} : {}) });
  const currentScope = useRef(scopeKey);
  const shown = data?.scope === scopeKey ? data : null;
  useEffect(() => {
    currentScope.current = scopeKey;
    const id = ++request.current; load.current?.abort();
    if (!open) return;
    const controller = new AbortController(); load.current = controller;
    queueMicrotask(() => { if (id === request.current) { setLoading(true); setMessage(null); setData(null); } });
    const params = new URLSearchParams(Object.entries(JSON.parse(scopeKey)).map(([key,value]) => [key,String(value)]));
    void fetch(`/api/v1/acquisition/versions?${params}`,{cache:"no-store",signal:controller.signal}).then(async response => {
      const value = await response.json() as Versions & {detail?:string}; if (!response.ok) throw new Error(value.detail || "Could not load rejected versions.");
      if (id === request.current) setData({...value,scope:scopeKey});
    }).catch(error => { if (!controller.signal.aborted && id === request.current) setMessage(error instanceof Error ? error.message : "Could not load rejected versions."); })
      .finally(() => { if (id === request.current) setLoading(false); });
    return () => controller.abort();
  },[open,scopeKey,revision]);
  async function restore(hash?: string) {
    if (saving) return;
    load.current?.abort(); const id = ++request.current, scope = scopeKey;
    setSaving(true); setMessage(null);
    try {
      const response = await fetch("/api/v1/acquisition/versions",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...JSON.parse(scope),action:hash ? "restore" : "reset",...(hash ? {hash} : {})})});
      const value = await response.json() as Versions & {detail?:string}; if (!response.ok) throw new Error(value.detail || "Could not restore playback versions.");
      if (id === request.current && scope === currentScope.current) { setData({...value,scope}); setMessage(hash ? "Version restored for selection." : "Rejected versions reset for this title."); }
    } catch (error) { if (id === request.current && scope === currentScope.current) setMessage(error instanceof Error ? error.message : "Could not restore playback versions."); }
    finally { setSaving(false); }
  }
  if (title.mediaType === "series" && !episodes.length) return null;
  return <details className={styles.maintenance} onToggle={event => { if (event.target === event.currentTarget) setOpen(event.currentTarget.open); }}>
    <summary>Playback source maintenance</summary>
    {open ? <div className={styles.content}>
      <p>Restore copies skipped by “Try another version”. Changes apply to this {title.mediaType === "series" ? "episode" : "movie"} for the household; compatibility checks still apply.</p>
      {title.mediaType === "series" ? <label className={styles.episode}>Episode<select value={episode ? episodeKey(episode) : ""} disabled={saving} onChange={event => setSelected(event.target.value)}>{episodes.map(row => <option key={episodeKey(row)} value={episodeKey(row)}>S{row.seasonNumber} E{row.episodeNumber} · {row.episodeName}</option>)}</select></label> : null}
      {loading ? <p role="status">Loading rejected versions…</p> : shown ? <>
        {!shown.count ? <p>No rejected versions for this {title.mediaType === "series" ? "episode" : "movie"}.</p> : <>
          <ul className={styles.list}>{shown.versions.map(row => <li key={row.hash}><div><span>{row.label}</span><small>{row.hash.slice(0,12)} · {new Date(row.rejectedAt).toLocaleDateString()}</small></div><button type="button" disabled={saving} onClick={() => void restore(row.hash)} aria-label={`Restore ${row.label}`}>Restore</button></li>)}</ul>
          {shown.count > shown.versions.length ? <p>Showing the latest {shown.versions.length} of {shown.count} rejected versions.</p> : null}
          <button type="button" className={styles.reset} disabled={saving} onClick={() => void restore()}>Reset all rejected versions ({shown.count})</button>
        </>}
      </> : !loading ? <button type="button" disabled={saving} onClick={() => setRevision(value => value+1)}>Retry loading</button> : null}
      {saving ? <p role="status">Restoring…</p> : null}
      {message ? <p role="status" aria-live="polite">{message}</p> : null}
    </div> : null}
  </details>;
}
