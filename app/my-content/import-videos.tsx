"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { ImportBatch, ImportItem } from "@/modules/my-content/import-store";
import type { MyContentCollection } from "@/modules/my-content/library";
import { useModalDialog } from "../use-modal-dialog";
import { AppLink } from "../app-link";
import styles from "./my-content.module.css";

type Batch = Omit<ImportBatch, "provider_scope" | "dismissed_at"> & { items: ImportItem[] };
const importsUrl = "/api/v1/my-content/imports";
const stateLabels: Record<ImportItem["state"], string> = {
  queued: "Queued", downloading: "Downloading", finishing: "Adding to destinations", complete: "Added", failed: "Needs attention",
};
const settled = (item: ImportItem) => item.state === "complete" || item.state === "failed";
const finished = (batch: Batch) => batch.items.length > 0 && batch.items.every(settled);

export function ImportVideos({ open, collections, onClose, onImported }: {
  open: boolean; collections: MyContentCollection[]; onClose: () => void; onImported: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const linksHelp = useId();
  const [links, setLinks] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [airlock, setAirlock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [dismissing, setDismissing] = useState<string | null>(null);
  const lastSubmission = useRef<{ input: string; id: string } | null>(null);
  const lastAdded = useRef<string | null>(null);
  useModalDialog(dialog, open);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => { timer = setTimeout(() => { void load(); }, 5000); };
    async function load() {
      try {
        const response = await fetch(importsUrl, { cache: "no-store", signal: controller.signal });
        const body = await response.json() as { batches?: Batch[]; detail?: string };
        if (!response.ok || !Array.isArray(body.batches)) throw new Error(body.detail ?? "Could not load recent imports.");
        if (controller.signal.aborted) return;
        const added = JSON.stringify(body.batches.flatMap(batch => batch.items.flatMap(item => {
          const destinations = Object.keys(item.collections).filter(id => item.collections[id] === "added").sort();
          if (item.airlock === "saved") destinations.push("airlock");
          return destinations.length ? [[batch.id, item.video_id, destinations]] : [];
        })));
        if (lastAdded.current !== null && added !== lastAdded.current) onImported();
        lastAdded.current = added;
        setBatches(body.batches);
        setHistoryError("");
        if (body.batches.some(batch => batch.items.some(item => !settled(item)))) schedule();
      } catch (reason) {
        if (controller.signal.aborted) return;
        setHistoryError(reason instanceof Error ? reason.message : "Could not load recent imports.");
        schedule();
      }
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [onImported, revision]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const lines = links.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const collectionIds = selected.filter(id => collections.some(collection => collection.id === id));
    if (!collectionIds.length && !creating && !airlock) { setFormError("Choose or create a collection, or save the videos to AirLock."); return; }
    const input = { links: lines, collectionIds, saveToAirLock: airlock, ...(creating ? { newCollectionName: name.trim() } : {}) };
    const serialized = JSON.stringify(input);
    if (lastSubmission.current?.input !== serialized) lastSubmission.current = { input: serialized, id: crypto.randomUUID() };
    const { id } = lastSubmission.current;
    setBusy(true); setFormError("");
    try {
      const response = await fetch(importsUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, ...input }) });
      const body = await response.json() as { id?: string; detail?: string };
      const recorded = response.status === 503 && body.id === id;
      if (!response.ok && !recorded) throw new Error(body.detail ?? "The import could not start.");
      setNotice(recorded ? "The batch was saved. Use Retry in Recent imports to start it." : "Import started. You can leave this page while it runs.");
      setLinks(""); setSelected([]); setCreating(false); setName(""); setAirlock(false); lastSubmission.current = null;
      setRevision(value => value + 1);
      if (creating) onImported();
      dialog.current?.close();
    } catch (reason) {
      setFormError(reason instanceof Error ? reason.message : "The import could not start.");
    } finally { setBusy(false); }
  }

  async function retry(id: string) {
    setRetrying(id); setNotice("");
    try {
      const response = await fetch(`${importsUrl}/${id}/retry`, { method: "POST" });
      if (!response.ok) {
        const body = await response.json() as { detail?: string };
        throw new Error(body.detail ?? "The import could not be retried.");
      }
      setNotice("Import checked. Watch Recent imports for progress.");
      setRevision(value => value + 1);
    } catch (reason) { setNotice(reason instanceof Error ? reason.message : "The import could not be retried."); }
    finally { setRetrying(null); }
  }

  async function dismiss(id?: string) {
    setDismissing(id ?? "all");
    setNotice("");
    try {
      const response = await fetch(id ? `${importsUrl}/${id}` : importsUrl, { method: "DELETE" });
      const body = await response.json() as { dismissed?: number; detail?: string };
      if (!response.ok || typeof body.dismissed !== "number") throw new Error(body.detail ?? "Could not clear import history.");
      if (id) {
        setBatches(current => current.filter(batch => batch.id !== id));
        setNotice("Import dismissed.");
      } else {
        setNotice(body.dismissed === 1 ? "Cleared 1 import." : `Cleared ${body.dismissed} imports.`);
      }
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : "Could not clear import history.");
    } finally {
      setRevision(value => value + 1);
      setDismissing(null);
    }
  }

  const historyBusy = retrying !== null || dismissing !== null;

  return <>
    <dialog ref={dialog} className={styles.dialog} aria-labelledby={title} onClose={onClose} onCancel={event => { if (busy) event.preventDefault(); }}>
      <form onSubmit={submit}>
        <div className={styles.dialogHeading}><h2 id={title}>Import YouTube videos</h2>
          <button type="button" className={styles.iconButton} aria-label="Close dialog" disabled={busy} onClick={() => dialog.current?.close()}>×</button></div>
        <fieldset className={styles.importFields} disabled={busy}>
          <label className={styles.field}>YouTube links
            <textarea rows={4} required maxLength={24_000} value={links} aria-describedby={linksHelp} onChange={event => setLinks(event.target.value)} />
            <small id={linksHelp}>Paste one link per line. You can import up to 10 videos at a time.</small>
          </label>
          <fieldset className={styles.importFields}>
            <legend>Collections</legend>
            {collections.length ? <div className={styles.importChoices}>{collections.map(collection => <label key={collection.id} className={styles.importCheck}>
              <input type="checkbox" checked={selected.includes(collection.id)} onChange={event => {
                const checked = event.target.checked;
                setSelected(current => checked ? [...current, collection.id] : current.filter(id => id !== collection.id));
              }} />{collection.name}
            </label>)}</div> : null}
            <label className={styles.importCheck}><input type="checkbox" checked={creating} onChange={event => setCreating(event.target.checked)} />Create a new collection</label>
            {creating ? <label className={styles.field}>Collection name<input maxLength={120} required value={name} onChange={event => setName(event.target.value)} /></label> : null}
          </fieldset>
          <label className={styles.importCheck}><input type="checkbox" checked={airlock} onChange={event => setAirlock(event.target.checked)} />Save to AirLock</label>
          <p className={styles.importHelp}>Without AirLock, a video is available while TorBox keeps its download.</p>
        </fieldset>
        {formError ? <p className={styles.error} role="alert">{formError}</p> : null}
        <div className={styles.formActions}>
          <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="submit" className={styles.primaryButton} disabled={busy}>{busy ? "Starting…" : "Start import"}</button>
        </div>
      </form>
    </dialog>
    {notice ? <p className={`${styles.notice} ${styles.importDesktop}`} role="status">{notice}</p> : null}
    {batches.length || historyError ? <details className={`${styles.importHistory} ${styles.importDesktop}`} open={Boolean(notice) || undefined}>
      <summary>Recent imports</summary>
      {historyError ? <p className={styles.error} role="status">{historyError}</p> : null}
      {batches.some(finished) ? <div className={styles.importHistoryActions}>
        <button type="button" className={styles.secondaryButton} disabled={historyBusy} onClick={() => void dismiss()}>
          {dismissing === "all" ? "Clearing…" : "Clear finished"}
        </button>
      </div> : null}
      {batches.map(batch => <div className={styles.importBatch} key={batch.id}>
        <div className={styles.importBatchHeading}>
          <time dateTime={batch.created_at}>{new Date(batch.created_at).toLocaleString()}</time>
          {batch.items.some(item => item.state === "failed") || batch.items.every(item => item.state === "queued")
            ? <button type="button" className={styles.secondaryButton} disabled={historyBusy} onClick={() => void retry(batch.id)}>{retrying === batch.id ? "Retrying…" : "Retry"}</button> : null}
          {finished(batch) ? <button type="button" className={`${styles.secondaryButton} ${styles.importDismiss}`} disabled={historyBusy}
            onClick={() => void dismiss(batch.id)}>{dismissing === batch.id ? "Dismissing…" : "Dismiss"}</button> : null}
        </div>
        <ul>{batch.video_ids.map(id => {
          const item = batch.items.find(entry => entry.video_id === id);
          if (!item) return null;
          return <li key={id}><span>{`youtu.be/${id}`}</span><span>{stateLabels[item.state]}</span>{item.error ? <small>{item.error}</small> : null}</li>;
        })}</ul>
        {batch.collection_ids.length ? <div className={styles.importDestinations}>{batch.collection_ids.map(id => {
          const collection = collections.find(entry => entry.id === id);
          return collection ? <AppLink href={`/my-content/collections/${id}`} key={id}>{collection.name}</AppLink> : null;
        })}</div> : null}
      </div>)}
    </details> : null}
  </>;
}
