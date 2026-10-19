"use client";
import { useEffect, useRef, useState } from "react";
import type { UserAccount } from "@/modules/accounts/model";
import { CatalogHeader } from "../catalog-header";
import { acquireWatch, contextFor } from "../acquisition-client";
import { playbackHref } from "../playback-history";
import { downloadDirectory, readDownloads, writeDownloads, type DeviceDownload } from "./store";
import styles from "./downloads.module.css";
import { NativeDownloadAction } from "./native-download-action";


const activeStates = new Set(["acquiring", "preparing", "transferring"]);
export function DownloadsView({ account }: { account: UserAccount }) {
  const [items, setItems] = useState<DeviceDownload[]>([]); const [loaded, setLoaded] = useState(false);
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
      update(row.id, { state: "acquiring", detail: "Finding a ready TorBox source…", progress: null });
      const href = row.sourceHref || await acquireWatch(row.title, row.target, (detail) => update(row.id, { detail }), signal, { download: true, directOnly: true, preferCompatible, preferSdr: preferCompatible, resume: false });
      const sourceHref = playbackHref(href, contextFor(row.title, row.target));
      const response = await fetch("/api/v1/downloads/direct", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ href: sourceHref }), signal });
      const result = await response.json() as { fileName?: string; size?: number; detail?: string };      signal.throwIfAborted();
      if (!response.ok) throw new Error(result.detail || "Could not obtain a TorBox download link.");
      update(row.id, { sourceHref, exportId: undefined, fileName: result.fileName, total: result.size ?? null, state: "ready", received: 0, progress: null, detail: "Ready on TorBox. Download the original file directly to this device." });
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
    if (!row.sourceHref) {      try { const dir = await downloadDirectory(account.id); await dir.removeEntry(`${row.id}.mp4`); } catch { /* Already absent. */ }    }
    if (row.exportId) await fetch(`/api/v1/downloads/${row.exportId}`, { method: "DELETE" }).catch(() => {});
    replace(rows.current.filter((item) => item.id !== row.id));
  }
  return <main className={styles.page}><CatalogHeader section="account" account={account} mobileTitle="Downloads" /><h1>Downloads</h1>
    <p className={styles.notice}><a href="/offline.html">Open offline player</a> to watch a saved video from Files and sync its resume position when you reconnect. Open it once online before travelling.</p>
    <p className={styles.notice}>New downloads transfer the original file straight from TorBox to your device, without storing or converting it on Novi. Your browser manages the transfer; Novi cannot confirm completion. If a file opens instead of saving, use the browser’s save control or Download copy in VLC. External subtitle files are not included.</p>
    <label className={styles.preference}><input type="checkbox" checked={preferCompatible} onChange={(event) => { setPreferCompatible(event.target.checked); localStorage.setItem(`novi:download-compatible:${account.id}`, String(event.target.checked)); }} />Prefer device-compatible sources for new downloads</label>
    <p className={styles.notice}>Prefer broadly compatible H.264/SDR releases using this browser’s playback capabilities. Existing compatibility checks inspect selected sources; unsupported files are replaced rather than converted. Original formats are preserved. VLC may support more formats than this browser.</p>
    {!loaded ? <p>Loading downloads…</p> : !items.length ? <p>Choose Download to Files on a movie or Download episode on an episode. Downloads on this device will appear here.</p> : <div className={styles.list}>{items.map((row) => <article className={styles.row} key={row.id}><div><h2>{row.title.name}{row.target.kind === "episode" ? ` · S${row.target.seasonNumber} E${row.target.episodeNumber}` : ""}</h2><p role="status">{row.detail}</p>{["preparing", "transferring"].includes(row.state) ? <progress aria-label={`${row.title.name} ${row.state === "preparing" ? "preparation" : "download"} progress`} max={1} value={row.progress ?? undefined} /> : null}{row.total ? <small>{bytes(row.total)} file size</small> : null}</div>
      <div className={styles.actions}>{["ready", "handed-off"].includes(row.state) && (row.sourceHref || row.exportId) ? <NativeDownloadAction sourceHref={row.sourceHref} exportId={row.exportId} onRequested={() => update(row.id, { state: "handed-off", detail: "Download requested. Safari/browser manages progress; check Files when finished." })} onExpired={() => update(row.id, { state: "failed", detail: "The file is no longer available. Use Start again." })} /> : null}
        {activeStates.has(row.state) || row.state === "queued" ? <button type="button" onClick={() => void cancel(row)}>Cancel</button> : null}
        {["failed", "interrupted"].includes(row.state) ? <><button type="button" onClick={() => update(row.id, { state: "queued", received: 0, detail: "Queued to retry." })}>Retry</button><button type="button" onClick={() => update(row.id, { state: "queued", exportId: undefined, sourceHref: undefined, received: 0, detail: "Finding a new source…" })}>Start again</button></> : null}

        {!activeStates.has(row.state) && row.state !== "queued" ? <button type="button" onClick={() => void remove(row)}>{row.sourceHref ? "Remove from list" : "Remove prepared copy"}</button> : null}
      </div></article>)}</div>}
  </main>;
}
function bytes(value: number) { return value >= 1024 ** 3 ? `${(value / 1024 ** 3).toFixed(2)} GB` : `${(value / 1024 ** 2).toFixed(1)} MB`; }
