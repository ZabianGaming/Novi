"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { MyContentCollection, MyContentItem } from "@/modules/my-content/library";
import { useModalDialog } from "../use-modal-dialog";
import { editorItems, toItemRefs, type EditorRow } from "./my-content-model";
import { createCollectionRequest, saveCollectionRequest } from "./collection-requests";
import styles from "./my-content.module.css";

/** Create a collection (name only) or edit one: name, description, ordered videos and custom titles. */
export function CollectionEditor({ collection, all, open, onClose, onSaved }: { collection: MyContentCollection | null; all: MyContentItem[]; open: boolean; onClose: () => void; onSaved: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null); const titleId = useId();
  const [name, setName] = useState(""); const [description, setDescription] = useState("");
  const [rows, setRows] = useState<EditorRow[]>([]); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  useModalDialog(dialog, open);
  useEffect(() => {
    if (!open) return;
    setName(collection?.name ?? ""); setDescription(collection?.description ?? ""); setError("");
    setRows(collection ? editorItems(collection.refs ?? [], all) : []);
  }, [open, collection, all]);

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
      onSaved(); dialog.current?.close();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "The collection could not be saved."); }
    finally { setBusy(false); }
  }

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId} onClose={onClose}>
    <form onSubmit={submit}>
      <div className={styles.dialogHeading}><h2 id={titleId}>{collection ? "Edit collection" : "New collection"}</h2>
        <button className={styles.iconButton} type="button" aria-label="Close dialog" onClick={() => dialog.current?.close()}>×</button></div>
      <label className={styles.field}>Name<input value={name} maxLength={120} required onChange={(event) => setName(event.target.value)} /></label>
      <label className={styles.field}>Description<textarea value={description} maxLength={1000} rows={2} onChange={(event) => setDescription(event.target.value)} /></label>
      {collection ? <>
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
