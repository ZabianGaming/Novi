"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { PlaylistInput, PlaylistSummary } from "@/modules/playlists/store";
import { PlaylistDialog, playlistRequest } from "./dialog";
import styles from "./playlists.module.css";

export function PlaylistButton({ item, className, iconOnly = false, menuItem = false, onDialogOpenChange }: { item: PlaylistInput; className: string; iconOnly?: boolean; menuItem?: boolean; onDialogOpenChange?: (open: boolean) => void }) {
  const pickerId = useId();
  const [open, setOpen] = useState(false); const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [loading, setLoading] = useState(false); const [busy, setBusy] = useState(false); const [creating, setCreating] = useState(false);
  const [name, setName] = useState(""); const [message, setMessage] = useState(""); const [error, setError] = useState(""); const [retry, setRetry] = useState(0);
  const nameInput = useRef<HTMLInputElement>(null);
  const membershipFocus = useRef<HTMLInputElement | null>(null);
  useEffect(() => { onDialogOpenChange?.(open); }, [open, onDialogOpenChange]);
  useEffect(() => { if (creating) nameInput.current?.focus(); }, [creating]);
  useEffect(() => { if (!busy && membershipFocus.current) { membershipFocus.current.focus(); membershipFocus.current = null; } }, [busy]);
  useEffect(() => {
    if (!open) return; const controller = new AbortController();
    void playlistRequest<{ playlists: PlaylistSummary[] }>(`/api/v1/playlists?mediaType=${item.mediaType}&mediaId=${encodeURIComponent(item.mediaId)}`, { signal: controller.signal })
      .then((value) => setPlaylists(value.playlists)).catch((failure) => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Playlists could not be loaded."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, item.mediaType, item.mediaId, retry]);

  async function toggle(playlist: PlaylistSummary, checked: boolean) {
    setBusy(true); setError("");
    try {
      await playlistRequest(`/api/v1/playlists/${playlist.id}/items`, { method: checked ? "PUT" : "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify(item) });
      setPlaylists((rows) => rows.map((row) => row.id === playlist.id ? { ...row, containsItem: checked, itemCount: Math.max(0, row.itemCount + (checked ? 1 : -1)) } : row));
      setMessage(checked ? `Added to ${playlist.name}.` : `Removed from ${playlist.name}.`);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "This title could not be saved."); }
    finally { setBusy(false); }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy || !name.trim()) return; setBusy(true); setError("");
    try {
      const { playlist } = await playlistRequest<{ playlist: PlaylistSummary }>("/api/v1/playlists", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: name.trim() }) });
      setPlaylists((rows) => [playlist, ...rows]); setName(""); setCreating(false);
      await playlistRequest(`/api/v1/playlists/${playlist.id}/items`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(item) });
      setPlaylists((rows) => rows.map((row) => row.id === playlist.id ? { ...row, containsItem: true, itemCount: 1 } : row));
      setMessage(`Created ${playlist.name} and added this title.`);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "The playlist could not be created."); }
    finally { setBusy(false); }
  }

  return <>
    <button data-title-icon={iconOnly ? "playlist" : undefined} className={className} type="button" role={menuItem ? "menuitem" : undefined} aria-label={iconOnly ? `Add ${item.title} to playlist` : undefined} title="Add to playlist" onClick={() => { setCreating(false); setName(""); setLoading(true); setError(""); setMessage(""); setOpen(true); }} aria-haspopup="dialog">{iconOnly ? <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M12 6h9M12 12h9M12 18h9M5 8v8M1 12h8" /></svg> : <><span aria-hidden="true">＋</span> Add to playlist</>}</button>
    <PlaylistDialog open={open} title="Add to playlist" onDismiss={() => setOpen(false)} dismissible={!busy}>
      <p className={styles.dialogSubtitle}>{item.title}</p>
      <div className={styles.pickerList} aria-busy={loading || busy}>
        {loading ? <p className={styles.muted}>Loading playlists…</p> : playlists.length ? playlists.map((playlist) => <label className={styles.pickerRow} key={playlist.id} htmlFor={`${pickerId}-save-${playlist.id}`} aria-disabled={busy}>
          <input id={`${pickerId}-save-${playlist.id}`} aria-label={`Save ${item.title} in ${playlist.name}`} type="checkbox" checked={playlist.containsItem} disabled={busy} onChange={(event) => { membershipFocus.current = event.currentTarget; void toggle(playlist, event.target.checked); }} />
          <span><strong>{playlist.name}</strong><small>{playlist.itemCount} {playlist.itemCount === 1 ? "title" : "titles"}</small></span>
        </label>) : !error ? <p className={styles.muted}>You haven’t created any playlists yet.</p> : null}
      </div>
      <p className={error ? styles.error : styles.message} role={error ? "alert" : "status"}>{error || message}</p>
      {error && !playlists.length ? <button className={styles.secondaryButton} type="button" onClick={() => { setLoading(true); setError(""); setRetry((value) => value + 1); }} disabled={busy}>Retry</button> : null}
      {creating ? <form className={styles.newPlaylistForm} onSubmit={(event) => void create(event)}>
        <label htmlFor={`${pickerId}-new-title-playlist`}>Playlist name</label><input ref={nameInput} id={`${pickerId}-new-title-playlist`} value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required disabled={busy} />
        <div className={styles.formActions}><button className={styles.secondaryButton} type="button" disabled={busy} onClick={() => setCreating(false)}>Cancel</button><button className={styles.primaryButton} disabled={busy || !name.trim()}>{busy ? "Saving…" : "Create and add"}</button></div>
      </form> : <div className={styles.dialogFooter}><button className={styles.secondaryButton} type="button" onClick={() => setCreating(true)} disabled={busy || loading}>New playlist</button><button className={styles.primaryButton} type="button" disabled={busy} onClick={() => setOpen(false)}>Done</button></div>}
    </PlaylistDialog>
  </>;
}
