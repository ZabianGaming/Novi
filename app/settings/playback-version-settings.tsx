"use client";
import { useEffect, useRef, useState } from "react";
import styles from "./playback-version-settings.module.css";

type Version = { hash: string; label: string; rejectedAt: string };
type Item = { item: string; tvdbId: number; mediaType: "movie" | "series"; season: number | null; episode: number | null; title: string; episodeName: string | null; versions: Version[] };

export function itemLabel(item: Item) {
  return item.mediaType === "series" ? `${item.title} · S${item.season} E${item.episode}${item.episodeName ? ` · ${item.episodeName}` : ""}` : item.title;
}

/** Household-wide restore for copies skipped by "Try another version" (formerly under each title's options). */
export function PlaybackVersionSettings({ configured }: { configured: boolean }) {
  const [items, setItems] = useState<Item[] | null>(null), [loading, setLoading] = useState(configured), [saving, setSaving] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null), [revision, setRevision] = useState(0);
  const request = useRef(0);
  useEffect(() => {
    if (!configured) return;
    const id = ++request.current, controller = new AbortController();
    queueMicrotask(() => { if (id === request.current) { setLoading(true); setMessage(null); } });
    void fetch("/api/v1/acquisition/versions/rejected", { cache: "no-store", signal: controller.signal }).then(async response => {
      const value = await response.json() as { items?: Item[]; detail?: string };
      if (!response.ok) throw new Error(value.detail || "Could not load rejected versions.");
      if (id === request.current) setItems(value.items ?? []);
    }).catch(error => { if (!controller.signal.aborted && id === request.current) setMessage(error instanceof Error ? error.message : "Could not load rejected versions."); })
      .finally(() => { if (id === request.current) setLoading(false); });
    return () => controller.abort();
  }, [configured, revision]);

  async function restore(item: Item, hash?: string) {
    if (saving) return;
    setSaving(item.item); setMessage(null);
    try {
      const response = await fetch("/api/v1/acquisition/versions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tvdbId: item.tvdbId, mediaType: item.mediaType, ...(item.mediaType === "series" ? { season: item.season, episode: item.episode } : {}), action: hash ? "restore" : "reset", ...(hash ? { hash } : {}) }) });
      const value = await response.json() as { versions?: Version[]; detail?: string };
      if (!response.ok) throw new Error(value.detail || "Could not restore playback versions.");
      const remaining = value.versions ?? [];
      setItems(current => (current ?? []).flatMap(row => row.item !== item.item ? [row] : remaining.length ? [{ ...row, versions: remaining }] : []));
      setMessage(hash ? `Version restored for ${itemLabel(item)}.` : `Rejected versions reset for ${itemLabel(item)}.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not restore playback versions."); }
    finally { setSaving(null); }
  }

  if (!configured) return null;
  const total = items?.reduce((sum, item) => sum + item.versions.length, 0) ?? 0;
  return <section className={styles.panel} aria-labelledby="playback-source-maintenance">
    <div className={styles.header}>
      <div><span>Playback source maintenance</span><h3 id="playback-source-maintenance">{items ? `${total} rejected ${total === 1 ? "version" : "versions"}` : "Rejected versions"}</h3></div>
      <button type="button" onClick={() => setRevision(value => value + 1)} disabled={loading || saving !== null}>{loading ? "Refreshing…" : "Refresh"}</button>
    </div>
    <p className={styles.intro}>Restore copies skipped by “Try another version”. Changes apply to that movie or episode for the household; compatibility checks still apply.</p>
    {message ? <p className={styles.message} role="status" aria-live="polite">{message}</p> : null}
    {items && !items.length && !loading ? <p className={styles.empty}>No rejected versions.</p> : null}
    {items?.length ? <div className={styles.list}>{items.map(item => <article className={styles.item} key={item.item} aria-busy={saving === item.item}>
      <div className={styles.itemHeading}><h4>{itemLabel(item)}</h4>{item.versions.length > 1 ? <button type="button" disabled={saving !== null} onClick={() => void restore(item)}>Reset all ({item.versions.length})</button> : null}</div>
      <ul>{item.versions.map(version => <li key={version.hash}><div><span>{version.label}</span><small>{version.hash.slice(0, 12)} · {new Date(version.rejectedAt).toLocaleDateString()}</small></div><button type="button" disabled={saving !== null} onClick={() => void restore(item, version.hash)} aria-label={`Restore ${version.label}`}>Restore</button></li>)}</ul>
    </article>)}</div> : null}
  </section>;
}
