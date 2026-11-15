"use client";

import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { MyContentCollection, MyContentItem } from "@/modules/my-content/library";
import { useModalDialog } from "../use-modal-dialog";
import { MobileIcon } from "../mobile-icon";
import { changeItemsRequest, createCollectionWithIdRequest, renameVideoRequest } from "./collection-requests";
import styles from "./my-content.module.css";

const message = (reason: unknown, fallback: string) => reason instanceof Error ? reason.message : fallback;

/** A small yes/no dialog, e.g. before deleting a collection. */
export function ConfirmDialog({ open, title, children, confirmLabel, busy = false, error = "", onConfirm, onCancel }: { open: boolean; title: string; children: ReactNode; confirmLabel: string; busy?: boolean; error?: string; onConfirm: () => void; onCancel: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null); const titleId = useId();
  useModalDialog(dialog, open);
  return <dialog ref={dialog} className={`${styles.dialog} ${styles.smallDialog}`} aria-labelledby={titleId} onClose={onCancel}>
    <h2 id={titleId} className={styles.smallDialogTitle}>{title}</h2>
    <div className={styles.muted}>{children}</div>
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
    <div className={styles.formActions}>
      <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button>
      <button type="button" className={styles.dangerButton} disabled={busy} onClick={onConfirm}>{busy ? "Working…" : confirmLabel}</button>
    </div>
  </dialog>;
}

/** Renames a video everywhere in Novi; "Use file name" goes back to the name from TorBox. */
export function RenameDialog({ item, onClose, onSaved }: { item: MyContentItem | null; onClose: () => void; onSaved: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null); const titleId = useId();
  const [name, setName] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const [shown, setShown] = useState<string | null>(null);
  if (item && shown !== item.id) { setShown(item.id); setName(item.title); setError(""); }
  else if (!item && shown) setShown(null);
  useModalDialog(dialog, Boolean(item));

  async function save(value: string | null) {
    if (!item) return;
    setBusy(true); setError("");
    try { await renameVideoRequest(item.id, value); onSaved(); dialog.current?.close(); }
    catch (reason) { setError(message(reason, "The video could not be renamed.")); }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent) { event.preventDefault(); const value = name.trim(); void save(value && value !== item?.fileTitle ? value : null); }

  return <dialog ref={dialog} className={`${styles.dialog} ${styles.smallDialog}`} aria-labelledby={titleId} onClose={onClose}>
    <form onSubmit={submit}>
      <div className={styles.dialogHeading}><h2 id={titleId}>Rename video</h2>
        <button className={styles.iconButton} type="button" aria-label="Close dialog" onClick={() => dialog.current?.close()}>×</button></div>
      <label className={styles.field}>Name<input value={name} maxLength={200} required onChange={(event) => setName(event.target.value)} /></label>
      {item ? <p className={styles.fileName}>File: {item.fileName}</p> : null}
      <p className={styles.muted}>The new name shows everywhere in Novi, including the TV.</p>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <div className={styles.formActions}>
        {item && item.title !== item.fileTitle ? <button type="button" className={`${styles.secondaryButton} ${styles.leadingAction}`} disabled={busy} onClick={() => void save(null)}>Use file name</button> : null}
        <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="submit" className={styles.primaryButton} disabled={busy || !name.trim()}>{busy ? "Saving…" : "Save"}</button>
      </div>
    </form>
  </dialog>;
}

const inCollection = (collection: MyContentCollection, id: string) => (collection.refs ?? []).some((ref) => `web:${ref.id}:${ref.fileId}` === id) || collection.items.some((item) => item.id === id);

/**
 * Puts videos into collections. For one video, a checkbox per collection adds or removes it
 * straight away; for several, choosing a collection adds them all. Either way a new
 * collection can be made on the spot.
 */
export function CollectionPicker({ ids, collections, onClose, onChanged, onAdded }: { ids: string[] | null; collections: MyContentCollection[]; onClose: () => void; onChanged: () => void; onAdded?: (summary: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null); const titleId = useId();
  const [busy, setBusy] = useState<string | null>(null); const [error, setError] = useState("");
  const [newName, setNewName] = useState(""); const [creating, setCreating] = useState(false);
  // Membership changes made while open, so checkboxes respond before the page reloads.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const changed = useRef(false);
  const [openFor, setOpenFor] = useState<string | null>(null);
  const key = ids ? ids.join(",") : null;
  if (key !== openFor) { setOpenFor(key); setToggled({}); setError(""); setNewName(""); setCreating(false); }
  useModalDialog(dialog, Boolean(ids?.length));
  const single = ids?.length === 1 ? ids[0] : null;

  function closed() { if (changed.current) onChanged(); changed.current = false; onClose(); }

  async function toggle(collection: MyContentCollection, member: boolean) {
    if (!single) return;
    setBusy(collection.id); setError("");
    try { await changeItemsRequest(collection.id, member ? { remove: [single] } : { add: [single] }); changed.current = true; setToggled((current) => ({ ...current, [collection.id]: !member })); }
    catch (reason) { setError(message(reason, "The collection could not be changed.")); }
    finally { setBusy(null); }
  }
  async function addAll(collection: { id: string; name: string }, existing: MyContentCollection | null) {
    if (!ids?.length) return;
    setBusy(collection.id); setError("");
    try {
      await changeItemsRequest(collection.id, { add: ids });
      const added = existing ? ids.filter((id) => !inCollection(existing, id)).length : ids.length;
      changed.current = true;
      onAdded?.(added === ids.length ? `Added ${added === 1 ? "1 video" : `${added} videos`} to ${collection.name}.`
        : `Added ${added === 1 ? "1 video" : `${added} videos`} to ${collection.name}; ${ids.length - added === 1 ? "1 was" : `${ids.length - added} were`} already there.`);
      dialog.current?.close();
    } catch (reason) { setError(message(reason, "The videos could not be added.")); }
    finally { setBusy(null); }
  }
  async function create(event: FormEvent) {
    event.preventDefault();
    const name = newName.trim(); if (!name || !ids?.length) return;
    setBusy("new"); setError("");
    try {
      const { collection } = await createCollectionWithIdRequest(name);
      changed.current = true;
      if (single) { await changeItemsRequest(collection.id, { add: [single] }); setToggled((current) => ({ ...current, [collection.id]: true })); onChanged(); changed.current = false; setNewName(""); setCreating(false); }
      else await addAll(collection, null);
    } catch (reason) { setError(message(reason, "The collection could not be created.")); }
    finally { setBusy(null); }
  }

  return <dialog ref={dialog} className={`${styles.dialog} ${styles.smallDialog}`} aria-labelledby={titleId} onClose={closed}>
    <div className={styles.dialogHeading}><h2 id={titleId}>{single ? "Add to collection" : `Add ${ids?.length ?? 0} videos to a collection`}</h2>
      <button className={styles.iconButton} type="button" aria-label="Close dialog" onClick={() => dialog.current?.close()}>×</button></div>
    {!collections.length ? <p className={styles.muted}>No collections yet. Make one below.</p> : <ul className={styles.pickerList}>{collections.map((collection) => {
      const member = toggled[collection.id] ?? (single ? inCollection(collection, single) : false);
      return <li key={collection.id}>{single
        ? <label className={styles.pickerRow}><input type="checkbox" checked={member} disabled={busy !== null} onChange={() => void toggle(collection, member)} /><span>{collection.name}</span>{busy === collection.id ? <small>Saving…</small> : null}</label>
        : <button type="button" className={styles.pickerRow} disabled={busy !== null} onClick={() => void addAll(collection, collection)}><span>{collection.name}</span><small>{busy === collection.id ? "Adding…" : collection.items.length === 1 ? "1 video" : `${collection.items.length} videos`}</small></button>}
      </li>;
    })}</ul>}
    {creating ? <form className={styles.newCollection} onSubmit={create}>
      <input aria-label="New collection name" placeholder="New collection name" value={newName} maxLength={120} required onChange={(event) => setNewName(event.target.value)} />
      <button type="submit" className={styles.primaryButton} disabled={busy !== null || !newName.trim()}>{busy === "new" ? "Creating…" : single ? "Create" : "Create and add"}</button>
    </form> : <button type="button" className={`${styles.secondaryButton} ${styles.newCollectionButton}`} disabled={busy !== null} onClick={() => setCreating(true)}><MobileIcon name="plus" />New collection…</button>}
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
  </dialog>;
}
