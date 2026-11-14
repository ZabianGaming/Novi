"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { MyContentCollection, MyContentItem } from "@/modules/my-content/library";
import { useModalDialog } from "../use-modal-dialog";
import { editorItems, toItemRefs, type EditorRow } from "./my-content-model";
import { createCollectionRequest, removeArtworkRequest, saveCollectionRequest, uploadArtworkRequest } from "./collection-requests";
import { prepareArtwork } from "./artwork-upload";
import styles from "./my-content.module.css";

type Kind = "poster" | "wallpaper";
type Slot = { src: string | null; uploaded: boolean; busy: boolean };

/** Create a collection (name only) or edit one: name, description, artwork, ordered videos and custom titles. */
export function CollectionEditor({ collection, all, open, artworkNeedsMigration = false, onClose, onSaved }: { collection: MyContentCollection | null; all: MyContentItem[]; open: boolean; artworkNeedsMigration?: boolean; onClose: () => void; onSaved: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null); const titleId = useId();
  const [name, setName] = useState(""); const [description, setDescription] = useState("");
  const [rows, setRows] = useState<EditorRow[]>([]); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const [slots, setSlots] = useState<Record<Kind, Slot>>({ poster: { src: null, uploaded: false, busy: false }, wallpaper: { src: null, uploaded: false, busy: false } });
  const artworkChanged = useRef(false); const previews = useRef<string[]>([]);
  const openRef = useRef(open);
  useEffect(() => { openRef.current = open; }, [open]);
  useModalDialog(dialog, open);
  // Start from the collection as it was when the dialog opened; reloads while open must not discard edits.
  const opened = useRef<MyContentCollection | null>(null);
  const [snapshot, setSnapshot] = useState<{ collection: MyContentCollection | null } | null>(null);
  if (open && !snapshot) {
    // Reset the form while rendering the newly opened dialog (no extra effect-driven render).
    setSnapshot({ collection });
    setName(collection?.name ?? ""); setDescription(collection?.description ?? ""); setError("");
    setRows(collection ? editorItems(collection.refs ?? [], all) : []);
    setSlots({
      poster: { src: collection?.artwork?.poster ? collection.posterUrl : null, uploaded: Boolean(collection?.artwork?.poster), busy: false },
      wallpaper: { src: collection?.artwork?.wallpaper ? collection.wallpaperUrl : null, uploaded: Boolean(collection?.artwork?.wallpaper), busy: false },
    });
  } else if (!open && snapshot) setSnapshot(null);
  useEffect(() => {
    if (!open || !snapshot) return;
    opened.current = snapshot.collection; artworkChanged.current = false;
  }, [open, snapshot]);
  useEffect(() => () => { for (const url of previews.current) URL.revokeObjectURL(url); }, []);

  async function changeArtwork(kind: Kind, file: File | null) {
    const target = opened.current; if (!target) return;
    setSlots((current) => ({ ...current, [kind]: { ...current[kind], busy: true } })); setError("");
    try {
      if (file) {
        const image = await prepareArtwork(file, kind);
        await uploadArtworkRequest(target.id, kind, image);
        const preview = URL.createObjectURL(image); previews.current.push(preview);
        setSlots((current) => ({ ...current, [kind]: { src: preview, uploaded: true, busy: false } }));
      } else {
        await removeArtworkRequest(target.id, kind);
        setSlots((current) => ({ ...current, [kind]: { src: null, uploaded: false, busy: false } }));
      }
      artworkChanged.current = true;
      // Closed while this upload was still running: closing already happened, so refresh now.
      if (!openRef.current) onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The artwork could not be saved.");
      setSlots((current) => ({ ...current, [kind]: { ...current[kind], busy: false } }));
    }
  }
  function closed() { if (artworkChanged.current) onSaved(); artworkChanged.current = false; onClose(); }

  const chosen = new Set(rows.map((row) => row.id));
  const available = all.filter((item) => !chosen.has(item.id));
  const move = (index: number, step: number) => setRows((current) => {
    const next = current.slice(); const target = index + step;
    if (target < 0 || target >= next.length) return current;
    [next[index], next[target]] = [next[target], next[index]]; return next;
  });

  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      if (collection) await saveCollectionRequest(collection.id, { name, description, items: toItemRefs(rows) });
      else await createCollectionRequest(name, description);
      artworkChanged.current = false; onSaved(); dialog.current?.close();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "The collection could not be saved."); }
    finally { setBusy(false); }
  }

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId} onClose={closed}>
    <form onSubmit={submit}>
      <div className={styles.dialogHeading}><h2 id={titleId}>{collection ? "Edit collection" : "New collection"}</h2>
        <button className={styles.iconButton} type="button" aria-label="Close dialog" onClick={() => dialog.current?.close()}>×</button></div>
      <label className={styles.field}>Name<input value={name} maxLength={120} required onChange={(event) => setName(event.target.value)} /></label>
      <label className={styles.field}>Description<textarea value={description} maxLength={1000} rows={2} onChange={(event) => setDescription(event.target.value)} /></label>
      {collection ? <>
        <h3 className={styles.editorHeading}>Artwork</h3>
        {artworkNeedsMigration ? <p className={styles.notice}>Artwork needs the database update. Ask the owner to run the My Content artwork migration.</p>
          : <div className={styles.artworkSlots}>{(["poster", "wallpaper"] as const).map((kind) => <div key={kind} className={styles.artworkSlot} data-kind={kind}>
            <span className={styles.artworkPreview}>{slots[kind].src ? <img src={slots[kind].src!} alt="" /> : <small>{kind === "poster" ? "Uses the wallpaper or a video thumbnail" : "Uses the poster or a video thumbnail"}</small>}</span>
            <strong>{kind === "poster" ? "Poster (2:3)" : "Wallpaper (16:9)"}</strong>
            <span className={styles.editorActions}>
              <label className={styles.secondaryButton} aria-disabled={slots[kind].busy || undefined}>{slots[kind].busy ? "Saving…" : slots[kind].uploaded ? "Replace" : "Upload"}
                <input className={styles.fileInput} type="file" accept="image/*" disabled={slots[kind].busy} onChange={(event) => { const file = event.target.files?.[0] ?? null; event.target.value = ""; if (file) void changeArtwork(kind, file); }} /></label>
              {slots[kind].uploaded ? <button type="button" className={styles.secondaryButton} disabled={slots[kind].busy} onClick={() => void changeArtwork(kind, null)}>Remove</button> : null}
            </span>
          </div>)}</div>}
        <h3 className={styles.editorHeading}>Videos in this collection</h3>
        {!rows.length ? <p className={styles.muted}>No videos yet. Add some below.</p> : <ol className={styles.editorList}>{rows.map((row, index) => <li key={row.id} data-missing={row.missing || undefined}>
          <span className={styles.editorTitle}><strong>{row.title}</strong>{row.missing ? <small>No longer in AirLock</small> : null}</span>
          {!row.missing ? <input aria-label={`Custom title for ${row.title}`} placeholder="Custom title (optional)" maxLength={200} value={row.customTitle} onChange={(event) => { const value = event.target.value; setRows((current) => current.map((entry) => entry.id === row.id ? { ...entry, customTitle: value } : entry)); }} /> : null}
          <span className={styles.editorActions}>
            {!row.missing ? <>
              <button type="button" className={styles.secondaryButton} aria-label={`Move ${row.title} up`} disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
              <button type="button" className={styles.secondaryButton} aria-label={`Move ${row.title} down`} disabled={index === rows.length - 1} onClick={() => move(index, 1)}>↓</button>
            </> : null}
            <button type="button" className={styles.secondaryButton} aria-label={`Remove ${row.title}`} onClick={() => setRows((current) => current.filter((entry) => entry.id !== row.id))}>Remove</button>
          </span>
        </li>)}</ol>}
        <h3 className={styles.editorHeading}>Add videos</h3>
        {!available.length ? <p className={styles.muted}>Every saved video is already in this collection.</p> : <ul className={styles.editorList}>{available.map((item) => <li key={item.id}>
          <span className={styles.editorTitle}><strong>{item.title}</strong></span>
          <span className={styles.editorActions}><button type="button" className={styles.secondaryButton} aria-label={`Add ${item.title}`} onClick={() => setRows((current) => [...current, { id: item.id, title: item.title, customTitle: "", missing: false }])}>Add</button></span>
        </li>)}</ul>}
      </> : null}
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <div className={styles.formActions}>
        <button type="button" className={styles.secondaryButton} onClick={() => dialog.current?.close()} disabled={busy}>Cancel</button>
        <button type="submit" className={styles.primaryButton} disabled={busy || !name.trim()}>{busy ? "Saving…" : collection ? "Save" : "Create"}</button>
      </div>
    </form>
  </dialog>;
}
