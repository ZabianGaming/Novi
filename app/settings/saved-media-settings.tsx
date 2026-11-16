"use client";
import { useRef, useState, type FormEvent } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import { VersionManager } from "./version-manager";
import { mediaRequest, type InspectedTorrent } from "./saved-media-workflow";
import { TitleIdentity } from "./version-manager-title";
import styles from "./saved-media.module.css";

export function SavedMediaSettings({ mediaType }: { mediaType: "movie" | "series" }) {
  const [query, setQuery] = useState(""), [titles, setTitles] = useState<CatalogItem[]>([]);
  const [title, setTitle] = useState<CatalogItem | null>(null), [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [searched, setSearched] = useState(false);
  const [pack, setPack] = useState<InspectedTorrent | null>(null);
  const lock = useRef(false);
  const searchInput = useRef<HTMLInputElement>(null);
  async function search(event: FormEvent) {
    event.preventDefault(); if (lock.current) return;
    lock.current = true; setBusy(true); setError("");
    try { const result = await mediaRequest<{ data: CatalogItem[] }>(`/api/v1/metadata/tvdb/search?query=${encodeURIComponent(query.trim())}&type=${mediaType}`); setTitles(result.data); setSearched(true); }
    catch (error) { setError((error as Error).message); }
    finally { lock.current = false; setBusy(false); }
  }
  return <div className={styles.manager}>
    <p className={styles.help}>Choose a title to manage its editions and saved files. Normal playback stays automatic unless you set a preference.</p>
    {pack && <div className={styles.notice}>Mapping another movie from <strong>{pack.name}</strong>. Select the next catalog title. <button type="button" onClick={() => setPack(null)}>Stop using this pack</button></div>}
    <form className={styles.inline} onSubmit={search}><label>Find a {mediaType === "movie" ? "movie" : "TV show"}<input ref={searchInput} value={query} onChange={event => setQuery(event.target.value)} required minLength={2} maxLength={120} /></label><button disabled={busy}>{busy ? "Searching..." : "Search catalog"}</button></form>
    {error && <p role="alert">{error}</p>}
    {searched && !titles.length && <p>No catalog titles found. Try another title or spelling.</p>}
    <ul className={styles.titleResults}>{titles.map(item => <li key={item.tvdbId}><button type="button" disabled={busy} className={styles.titleChoice} title={item.name} aria-label={`Manage versions for ${item.name}`} onClick={() => { setTitle(item); setOpen(true); }}><TitleIdentity title={item} /></button></li>)}</ul>
    {title && !open && <button type="button" onClick={() => setOpen(true)}>Reopen {title.name}</button>}
    {title && <VersionManager key={`${title.tvdbId}:${pack?.hash ?? ""}`} title={title} open={open} initialPack={pack} onClose={() => setOpen(false)} onMapAnother={torrent => { setPack(torrent); setTitle(null); setTitles([]); setQuery(""); setOpen(false); requestAnimationFrame(() => searchInput.current?.focus()); }} />}
  </div>;
}