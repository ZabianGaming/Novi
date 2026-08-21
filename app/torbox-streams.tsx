"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import styles from "./page.module.css";

interface TorBoxFile { id: number; name: string; size: number | null; mediaType: string | null; streamable: boolean; }
interface TorBoxDownload { id: number; name: string; state: string; progress: number; size: number | null; ready: boolean; cached: boolean; files: TorBoxFile[]; }

export function TorBoxStreams({ configured }: { configured: boolean }) {
  const [downloads, setDownloads] = useState<TorBoxDownload[]>([]);
  const [selected, setSelected] = useState<{ torrentId: number; file: TorBoxFile } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(configured);
  const [submitting, setSubmitting] = useState(false);

  const refresh = useCallback(async () => {
    if (!configured) return;
    setLoading(true);
    try {
      const response = await fetch("/api/v1/acquisition/torbox/downloads");
      const payload = await response.json() as { downloads?: TorBoxDownload[]; detail?: string };
      if (!response.ok) throw new Error(payload.detail || "TorBox downloads are unavailable.");
      setDownloads(payload.downloads ?? []); setMessage(null);
    } catch (error) { setMessage(error instanceof Error ? error.message : "TorBox downloads are unavailable."); }
    finally { setLoading(false); }
  }, [configured]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => { void refresh(); });
    return () => cancelAnimationFrame(frame);
  }, [refresh]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setSubmitting(true); setMessage(null);
    try {
      const response = await fetch("/api/v1/acquisition/torbox/downloads", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ magnet: data.get("magnet"), cachedOnly: data.get("cachedOnly") === "on" }) });
      const payload = await response.json() as { detail?: string };
      if (!response.ok) throw new Error(payload.detail || "TorBox rejected the download.");
      form.reset(); setMessage(payload.detail || "TorBox accepted the download."); await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "TorBox rejected the download."); }
    finally { setSubmitting(false); }
  }

  if (!configured) return <div className={styles.torboxSetup}><h3>TorBox setup required</h3><p>Add <code>TORBOX_API_KEY</code> to enable cloud acquisition and playback.</p></div>;

  return (
    <div className={styles.torboxConsole}>
      <form className={styles.torboxAdd} onSubmit={submit}><label htmlFor="torbox-magnet">Add a magnet to TorBox</label><div><input id="torbox-magnet" name="magnet" placeholder="magnet:?xt=urn:btih:…" required /><button type="submit" disabled={submitting}>{submitting ? "Adding…" : "Add"}</button></div><label className={styles.inlineCheck}><input type="checkbox" name="cachedOnly" /> Only if cached</label></form>
      <div className={styles.queueHeader}><div><span>Cloud queue</span><strong>{downloads.length} downloads</strong></div><button type="button" onClick={refresh} disabled={loading}>{loading ? "Refreshing…" : "Refresh"}</button></div>
      {message ? <p className={styles.torboxMessage}>{message}</p> : null}
      {selected ? <div className={styles.cloudPlayer}><div><strong>{selected.file.name}</strong><button type="button" onClick={() => setSelected(null)}>Close</button></div><video controls autoPlay playsInline src={`/api/v1/acquisition/torbox/streams/${selected.torrentId}/${selected.file.id}`}><track kind="captions" srcLang="en" label="Captions" /></video></div> : null}
      <div className={styles.downloadList}>
        {downloads.map((download) => {
          const media = download.files.filter((file) => file.streamable);
          return <article className={styles.downloadRow} key={download.id}><div className={styles.downloadMain}><span className={download.ready ? styles.readyDot : styles.preparingDot} /><div><h3>{download.name}</h3><p>{download.ready ? "Ready in TorBox" : `${Math.round(download.progress * 100)}% · Preparing`} · {formatBytes(download.size)}</p></div></div><div className={styles.downloadFiles}>{media.map((file) => <button type="button" key={file.id} disabled={!download.ready} onClick={() => setSelected({ torrentId: download.id, file })}>{download.ready ? "Play from TorBox" : "Preparing"}<small>{file.name}</small></button>)}</div></article>;
        })}
        {!loading && !downloads.length ? <p className={styles.emptyQueue}>No TorBox downloads yet.</p> : null}
      </div>
      <p className={styles.handoffNote}>Novi proxies byte-range playback after TorBox marks a file ready. Background local persistence and automatic handoff will attach to this same stream contract.</p>
    </div>
  );
}

function formatBytes(value: number | null) {
  if (value === null) return "Unknown size";
  const units = ["B", "KB", "MB", "GB", "TB"]; let size = value; let unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1; }
  return `${size >= 10 || unit === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[unit]}`;
}
