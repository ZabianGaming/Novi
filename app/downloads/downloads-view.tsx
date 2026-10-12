"use client";
import { useEffect, useRef, useState } from "react";
import type { UserAccount } from "@/modules/accounts/model";
import type { DownloadExport } from "@/modules/downloads/model";
import { CatalogHeader } from "../catalog-header";
import { acquireWatch, contextFor } from "../acquisition-client";
import { playbackHref } from "../playback-history";
import { downloadDirectory, readDownloads, writeDownloads, type DeviceDownload } from "./store";
import styles from "./downloads.module.css";


const activeStates = new Set(["acquiring", "preparing", "transferring"]);
export function DownloadsView({ account }: { account: UserAccount }) {
  const [items, setItems] = useState<DeviceDownload[]>([]); const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(""); const [saveMessage, setSaveMessage] = useState("");
  const rows = useRef<DeviceDownload[]>([]);
  const [preferCompatible, setPreferCompatible] = useState(true);
  const running = useRef<{ id: string; controller: AbortController } | null>(null);
  const mounted = useRef(false);
  function replace(next: DeviceDownload[]) { rows.current = next; writeDownloads(account.id, next); if (mounted.current) setItems(next); }
  function update(id: string, changes: Partial<DeviceDownload>) { replace(rows.current.map((row) => row.id === id ? { ...row, ...changes } : row)); }
  useEffect(() => {
    mounted.current = true;
    const initial = readDownloads(account.id).map((row) => activeStates.has(row.state) ? { ...row, state: "interrupted" as const, detail: "The app closed or changed pages. Retry to continue." } : row);
    rows.current = initial; writeDownloads(account.id, initial);
    const preference = localStorage.getItem(`novi:download-compatible:${account.id}`);
    const frame = requestAnimationFrame(() => { setPreferCompatible(preference !== "false"); setItems(initial); setLoaded(true); });
    return () => { cancelAnimationFrame(frame); mounted.current = false; running.current?.controller.abort(); };
    // This page owns device transfers for the authenticated account.
  }, [account.id]);

  async function process(row: DeviceDownload, controller: AbortController) {
    const signal = controller.signal;
    try {
      let exportId = row.exportId;
      if (!exportId) {
        update(row.id, { state: "acquiring", detail: "Finding a ready source…", progress: null });
        const href = await acquireWatch(row.title, row.target, (detail) => update(row.id, { detail }), signal, { preferCompatible });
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
      update(row.id, { state: "ready", received: 0, progress: 1, detail: "MP4 ready on the server. Open the download page in Safari to save it." });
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
    try { const dir = await downloadDirectory(account.id); await dir.removeEntry(`${row.id}.mp4`); } catch { /* Already absent. */ }
    if (row.exportId) await fetch(`/api/v1/downloads/${row.exportId}`, { method: "DELETE" }).catch(() => {});
    replace(rows.current.filter((item) => item.id !== row.id));
  }
  async function save(row: DeviceDownload) {
    if (!row.exportId) return;
    const tab = window.open("about:blank", "_blank");
    setSaving(row.id); setSaveMessage("");
    try {
      const response = await fetch(`/api/v1/downloads/${row.exportId}/handoff`, { method: "POST" });
      const value = await response.json() as { href?: string; detail?: string };
      if (!response.ok || !value.href) { if (response.status === 409 || response.status === 410) update(row.id, { state: "failed", detail: "Prepared file expired or unavailable. Use Start again." }); throw new Error(value.detail || "Could not open the download."); }
      if (tab) tab.location.href = value.href; else window.location.assign(value.href);
      update(row.id, { state: "handed-off", detail: "Download page opened. Safari manages transfer progress; check Files when finished." });
    } catch (failure) { tab?.close(); setSaveMessage(failure instanceof Error ? failure.message : "Could not open the download page."); }
    finally { setSaving(""); }
  }
  return <main className={styles.page}><CatalogHeader section="account" account={account} mobileTitle="Downloads" /><h1>Downloads</h1>
    <p className={styles.notice}>Novi prepares an MP4 on the server. On iPhone, open its download page in Safari, confirm the download prompt, then find the file in Files. Safari manages transfer progress; this page tracks preparation only. Home Screen web apps may not show download prompts. Subtitles are not included yet. Keep the prepared copy until Safari finishes downloading.</p>
    <label className={styles.preference}><input type="checkbox" checked={preferCompatible} onChange={(event) => { setPreferCompatible(event.target.checked); localStorage.setItem(`novi:download-compatible:${account.id}`, String(event.target.checked)); }} />Prefer device-compatible sources for new downloads</label>
    <p className={styles.notice}>Prefer H.264/SDR releases to reduce conversion. Release names are hints; Novi verifies the actual codecs. Cached-source priority remains in place.</p>
    {saveMessage ? <p role="alert">{saveMessage}</p> : null}
    {!loaded ? <p>Loading downloads…</p> : !items.length ? <p>Choose Download to Files on a movie or Download episode on an episode. Downloads on this device will appear here.</p> : <div className={styles.list}>{items.map((row) => <article className={styles.row} key={row.id}><div><h2>{row.title.name}{row.target.kind === "episode" ? ` · S${row.target.seasonNumber} E${row.target.episodeNumber}` : ""}</h2><p role="status">{row.detail}</p>{["preparing", "transferring"].includes(row.state) ? <progress aria-label={`${row.title.name} ${row.state === "preparing" ? "preparation" : "download"} progress`} max={1} value={row.progress ?? undefined} /> : null}{row.total ? <small>{bytes(row.total)} prepared on server</small> : null}</div>
      <div className={styles.actions}>{["ready", "handed-off"].includes(row.state) ? <button type="button" className={styles.save} disabled={saving === row.id} onClick={() => void save(row)}>Open download page</button> : null}
        {activeStates.has(row.state) || row.state === "queued" ? <button type="button" onClick={() => void cancel(row)}>Cancel</button> : null}
        {["failed", "interrupted"].includes(row.state) ? <><button type="button" onClick={() => update(row.id, { state: "queued", received: 0, detail: "Queued to retry." })}>Retry</button><button type="button" onClick={() => update(row.id, { state: "queued", exportId: undefined, received: 0, detail: "Finding a new source…" })}>Start again</button></> : null}

        {!activeStates.has(row.state) && row.state !== "queued" ? <button type="button" onClick={() => void remove(row)}>Remove prepared copy</button> : null}
      </div></article>)}</div>}
  </main>;
}
function bytes(value: number) { return value >= 1024 ** 3 ? `${(value / 1024 ** 3).toFixed(2)} GB` : `${(value / 1024 ** 2).toFixed(1)} MB`; }
function pause(ms: number, signal: AbortSignal) { return new Promise<void>((resolve, reject) => { if (signal.aborted) return reject(signal.reason); const cancel = () => { clearTimeout(timer); reject(signal.reason); }; const timer = window.setTimeout(() => { signal.removeEventListener("abort", cancel); resolve(); }, ms); signal.addEventListener("abort", cancel, { once: true }); }); }
