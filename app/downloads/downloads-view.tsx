"use client";
import { useEffect, useRef, useState } from "react";
import type { UserAccount } from "@/modules/accounts/model";
import type { DownloadExport } from "@/modules/downloads/model";
import { CatalogHeader } from "../catalog-header";
import { acquireWatch, contextFor } from "../acquisition-client";
import { playbackHref } from "../playback-history";
import { downloadDirectory, readDownloads, writeDownloads, type DeviceDownload } from "./store";
import styles from "./downloads.module.css";
import { createDeviceWriter } from "./device-writer";

const activeStates = new Set(["acquiring", "preparing", "transferring"]);
export function DownloadsView({ account }: { account: UserAccount }) {
  const [items, setItems] = useState<DeviceDownload[]>([]); const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(""); const [saveMessage, setSaveMessage] = useState("");
  const rows = useRef<DeviceDownload[]>([]); const files = useRef(new Map<string, File>());
  const running = useRef<{ id: string; controller: AbortController } | null>(null);
  const mounted = useRef(false);
  function replace(next: DeviceDownload[]) { rows.current = next; writeDownloads(account.id, next); if (mounted.current) setItems(next); }
  function update(id: string, changes: Partial<DeviceDownload>) { replace(rows.current.map((row) => row.id === id ? { ...row, ...changes } : row)); }
  useEffect(() => {
    mounted.current = true;
    const initial = readDownloads(account.id).map((row) => activeStates.has(row.state) ? { ...row, state: "interrupted" as const, detail: "The app closed or changed pages. Retry to continue." } : row);
    rows.current = initial; writeDownloads(account.id, initial);
    const frame = requestAnimationFrame(() => { setItems(initial); setLoaded(true); });
    const fileCache = files.current;
    void (async () => {
      for (const row of initial.filter((item) => ["ready", "handed-off"].includes(item.state))) {
        try { const dir = await downloadDirectory(account.id); const handle = await dir.getFileHandle(`${row.id}.mp4`); const blob = await handle.getFile(); files.current.set(row.id, new File([blob], row.fileName || "Novi-download.mp4", { type: "video/mp4" })); }
        catch { if (mounted.current) update(row.id, { state: "interrupted", detail: "Temporary browser storage is unavailable. Retry the download." }); }
      }
    })();
    return () => { cancelAnimationFrame(frame); mounted.current = false; running.current?.controller.abort(); fileCache.clear(); };
    // This page owns device transfers for the authenticated account.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account.id]);

  async function process(row: DeviceDownload, controller: AbortController) {
    const signal = controller.signal;
    try {
      let exportId = row.exportId;
      if (!exportId) {
        update(row.id, { state: "acquiring", detail: "Finding a ready source…", progress: null });
        const href = await acquireWatch(row.title, row.target, (detail) => update(row.id, { detail }), signal);
        const response = await fetch("/api/v1/downloads", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ href: playbackHref(href, contextFor(row.title, row.target)) }), signal });
        const job = await response.json() as DownloadExport & { detail: string };
        if (!response.ok) throw new Error(job.detail || "Could not prepare the download.");
        exportId = job.id; update(row.id, { exportId, fileName: job.fileName });
      }
      update(row.id, { state: "preparing", detail: "Preparing an iPhone-compatible MP4…", progress: null });
      let job: DownloadExport;
      while (true) {
        const response = await fetch(`/api/v1/downloads/${exportId}`, { signal, cache: "no-store" });
        job = await response.json() as DownloadExport;
        if (!response.ok) throw new Error("The prepared download is unavailable. Use Start again.");
        if (["failed", "cancelled"].includes(job.state)) throw new Error(job.detail);
        if (job.state === "ready") break;
        update(row.id, { detail: job.detail, progress: job.progress });
        await pause(2000, signal);
      }
      update(row.id, { fileName: job.fileName, total: job.size, progress: 0, received: 0 });
      const dir = await downloadDirectory(account.id);
      const estimate = await navigator.storage.estimate();
      if (job.size && estimate.quota && job.size + 64 * 1024 * 1024 > estimate.quota - (estimate.usage || 0)) throw new Error("Not enough temporary browser storage. Free space or use Download in browser.");
      const handle = await dir.getFileHandle(`${row.id}.mp4`, { create: true });
      const writer = await createDeviceWriter(handle);
      try {
        const response = await fetch(`/api/v1/downloads/${exportId}/file`, { signal });
        if (!response.ok || !response.body) throw new Error("The file transfer could not start.");
        update(row.id, { state: "transferring", detail: "Downloading to this device. Keep this page open." });
        const reader = response.body.getReader(); let received = 0; let lastUpdate = 0;
        try {
          while (true) { const { value, done } = await reader.read(); if (done) break; await writer.write(value); received += value.byteLength;
            if (Date.now() - lastUpdate > 250) { update(row.id, { received, progress: job.size ? Math.min(1, received / job.size) : null }); lastUpdate = Date.now(); }
          }
        } finally { await reader.cancel().catch(() => {}); }
        if (job.size && received !== job.size) throw new Error("The transfer was incomplete. Retry the download.");
        signal.throwIfAborted(); await writer.close();
        const blob = await handle.getFile(); files.current.set(row.id, new File([blob], job.fileName, { type: "video/mp4" }));
        update(row.id, { state: "ready", received, progress: 1, detail: "Ready. Tap Save to Files and choose a folder." });
      } catch (error) { await writer.abort().catch(() => {}); await dir.removeEntry(`${row.id}.mp4`).catch(() => {}); throw error; }
    } catch (failure) {
      const current = rows.current.find((item) => item.id === row.id);
      if (current?.state !== "cancelled") update(row.id, { state: signal.aborted ? "interrupted" : "failed", detail: signal.aborted ? "Download interrupted. Retry with this page open." : failure instanceof Error ? failure.message : "Download failed." });
    } finally { if (running.current?.id === row.id) running.current = null; if (mounted.current) setItems([...rows.current]); }
  }
  useEffect(() => {
    if (!loaded || running.current) return;
    const next = items.find((row) => row.state === "queued"); if (!next) return;
    const controller = new AbortController(); running.current = { id: next.id, controller }; void process(next, controller);
    // Updates advance this page's queue; ongoing transfers survive row progress updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, loaded]);

  async function cancel(row: DeviceDownload) {
    update(row.id, { state: "cancelled", detail: "Cancelled. Existing TorBox downloads are kept." });
    if (running.current?.id === row.id) running.current.controller.abort();
    if (row.exportId) await fetch(`/api/v1/downloads/${row.exportId}`, { method: "DELETE" }).catch(() => {});
  }
  async function remove(row: DeviceDownload) {
    if (activeStates.has(row.state)) await cancel(row);
    files.current.delete(row.id);
    try { const dir = await downloadDirectory(account.id); await dir.removeEntry(`${row.id}.mp4`); } catch { /* Already absent. */ }
    if (row.exportId) await fetch(`/api/v1/downloads/${row.exportId}`, { method: "DELETE" }).catch(() => {});
    replace(rows.current.filter((item) => item.id !== row.id));
  }
  async function save(row: DeviceDownload) {
    const file = files.current.get(row.id); if (!file) { setSaveMessage("The temporary file is still loading. Try again shortly."); return; }
    setSaving(row.id); setSaveMessage("");
    try {
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: row.title.name });
      else { const url = URL.createObjectURL(file); const anchor = document.createElement("a"); anchor.href = url; anchor.download = file.name; anchor.hidden = true; document.body.appendChild(anchor); anchor.click(); anchor.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 60000); }
      update(row.id, { state: "handed-off", detail: "Handed to your device. Confirm the file was saved in Files or Downloads." });
    } catch (failure) { if (!(failure instanceof DOMException && failure.name === "AbortError")) setSaveMessage("Sharing was unavailable. Try Save again or Download in browser."); }
    finally { setSaving(""); }
  }

  return <main className={styles.page}><CatalogHeader section="account" account={account} mobileTitle="Downloads" /><h1>Downloads</h1>
    <p className={styles.notice}>Keep Novi open on this page while preparing and downloading files. On iPhone, tap Save to Files when ready and choose On My iPhone for offline viewing. Files are MP4 with H.264 video and AAC audio; subtitles are not included yet. Temporary copies use browser storage until removed. Your saved Files copy is separate.</p>
    {saveMessage ? <p role="alert">{saveMessage}</p> : null}
    {!loaded ? <p>Loading downloads…</p> : !items.length ? <p>Choose Download to Files on a movie or Download episode on an episode. Downloads on this device will appear here.</p> : <div className={styles.list}>{items.map((row) => <article className={styles.row} key={row.id}><div><h2>{row.title.name}{row.target.kind === "episode" ? ` · S${row.target.seasonNumber} E${row.target.episodeNumber}` : ""}</h2><p role="status">{row.detail}</p>{["preparing", "transferring"].includes(row.state) ? <progress aria-label={`${row.title.name} ${row.state === "preparing" ? "preparation" : "download"} progress`} max={1} value={row.progress ?? undefined} /> : null}{row.received > 0 ? <small>{bytes(row.received)}{row.total ? ` / ${bytes(row.total)}` : ""}</small> : null}</div>
      <div className={styles.actions}>{["ready", "handed-off"].includes(row.state) ? <button type="button" className={styles.save} disabled={saving === row.id} onClick={() => void save(row)}>Save to Files</button> : null}
        {activeStates.has(row.state) || row.state === "queued" ? <button type="button" onClick={() => void cancel(row)}>Cancel</button> : null}
        {["failed", "interrupted"].includes(row.state) ? <><button type="button" onClick={() => update(row.id, { state: "queued", received: 0, detail: "Queued to retry." })}>Retry</button><button type="button" onClick={() => update(row.id, { state: "queued", exportId: undefined, received: 0, detail: "Finding a new source…" })}>Start again</button></> : null}
        {row.exportId && row.total !== null && row.total > 0 && ["ready", "handed-off", "failed", "interrupted"].includes(row.state) ? <a href={`/api/v1/downloads/${row.exportId}/file`} download>Download in browser</a> : null}
        {!activeStates.has(row.state) && row.state !== "queued" ? <button type="button" onClick={() => void remove(row)}>Remove temporary copy</button> : null}
      </div></article>)}</div>}
  </main>;
}
function bytes(value: number) { return value >= 1024 ** 3 ? `${(value / 1024 ** 3).toFixed(2)} GB` : `${(value / 1024 ** 2).toFixed(1)} MB`; }
function pause(ms: number, signal: AbortSignal) { return new Promise<void>((resolve, reject) => { if (signal.aborted) return reject(signal.reason); const cancel = () => { clearTimeout(timer); reject(signal.reason); }; const timer = window.setTimeout(() => { signal.removeEventListener("abort", cancel); resolve(); }, ms); signal.addEventListener("abort", cancel, { once: true }); }); }
