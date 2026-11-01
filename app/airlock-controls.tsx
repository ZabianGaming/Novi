"use client";

import { useEffect, useId, useRef, useState } from "react";
import { acquireWatch, type ActionTitle, type EpisodeActionTarget, type RequestTarget } from "./acquisition-client";
import styles from "./title/title.module.css";
import actionStyles from "./title/title-action-bar.module.css";

type Copy = { id: number; name: string; size: number | null; airlocked: boolean };
type Status = { used: number | null; capacity: number | null; saved: Copy[]; candidate: Copy | null };

export function AirlockControls({ title, target, episodes, compact = false }: { title: ActionTitle; target: RequestTarget; episodes: EpisodeActionTarget[]; compact?: boolean }) {
  const [inspected, setInspected] = useState(false);
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const descriptionId = useId();
  const active = !compact || inspected;
  const [episodeKey, setEpisodeKey] = useState("");
  const chosen = episodes.find(episode => `${episode.seasonNumber}:${episode.episodeNumber}` === episodeKey) ?? target;
  const scope = JSON.stringify({ title, target: chosen });
  const [data, setData] = useState<{ scope: string; status: Status } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const operation = useRef<AbortController | null>(null);
  const status = data?.scope === scope ? data.status : null;
  const saved = status?.saved[0];
  const supported = title.mediaType === "movie" || chosen.kind === "episode";

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    operation.current = controller;
    const timer = setTimeout(() => {
      setMessage(""); setFailed(false); setBusy(false);
      if (!supported) return;
      void request({ ...JSON.parse(scope), action: "status" }, controller.signal).then(status => {
        if (!controller.signal.aborted) setData({ scope, status });
      }).catch(() => { if (!controller.signal.aborted) { setFailed(true); setMessage("TorBox storage could not be checked."); } });
    }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [scope, supported, reload, active]);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    else if (!open && element.open) element.close();
  }, [open]);

  async function toggle() {
    const controller = operation.current;
    if (!controller || controller.signal.aborted || !status) return;
    const signal = controller.signal;
    const update = (text: string) => { if (!signal.aborted) setMessage(text); };
    setBusy(true);
    try {
      let torrentId = saved?.id;
      if (!saved) {
        update("Finding a suitable copy to save…");
        let href = await acquireWatch(title, chosen, update, signal, { directOnly: true });
        // Local history is useful for playback, but AirLock needs a TorBox copy.
        if (href.startsWith("/watch/local/")) href = await acquireWatch(title, chosen, update, signal, { directOnly: true, resume: false });
        const match = /^\/watch\/(\d+)\/(\d+)(?:\?|$)/.exec(href);
        if (!match) throw Error("A ready TorBox copy is required to save to AirLock.");
        torrentId = Number(match[1]);
      }
      update(saved ? "Releasing AirLock protection…" : "Saving the full torrent to AirLock…");
      await request({ ...JSON.parse(scope), action: saved ? "release" : "save", torrentId }, signal);
      let refreshed = await request({ ...JSON.parse(scope), action: "status" }, signal);
      for (let attempt = 0; attempt < 40 && refreshed.saved.some(copy => copy.id === torrentId) !== !saved; attempt++) {
        update("TorBox accepted the change. Waiting for its AirLock status to update…");
        await delay(signal);
        refreshed = await request({ ...JSON.parse(scope), action: "status" }, signal);
      }
      if (!signal.aborted) {
        setData({ scope, status: refreshed });
        update(refreshed.saved.some(copy => copy.id === torrentId) !== !saved ? "TorBox accepted the change but its status is still updating. Refresh storage status shortly." : saved ? "AirLock protection removed. The torrent remains in TorBox." : "Saved to AirLock. Novi will prefer this copy for playback when compatible.");
      }
    } catch (error) { update(error instanceof Error ? error.message : "The AirLock change failed."); }
    finally { if (!signal.aborted) setBusy(false); }
  }

  const label = title.mediaType === "series" && chosen.kind === "episode" ? `S${chosen.seasonNumber} E${chosen.episodeNumber}` : "this movie";
  const storageSummary = !status ? failed ? "Storage check unavailable. Open to retry." : "Open to check AirLock storage." : `${saved ? "Protected in AirLock" : "Save to TorBox AirLock"} · ${label}\n${saved?.name ?? status.candidate?.name ?? ""}\nFull torrent: ${bytes((saved ?? status.candidate)?.size ?? null)}. AirLock: ${bytes(status.used)} / ${bytes(status.capacity)} used.\nSaving or releasing affects the entire torrent, including other episodes in a pack.`;
  const controls = <div className={styles.retention}>
    {title.mediaType === "series" && episodes.length ? <label className={styles.airlockEpisode}>Save episode<select disabled={busy} value={episodeKey || (target.kind === "episode" ? `${target.seasonNumber}:${target.episodeNumber}` : "")} onChange={event => setEpisodeKey(event.target.value)}>{target.kind !== "episode" ? <option value="">Choose an episode</option> : null}{episodes.map(episode => <option key={`${episode.seasonNumber}:${episode.episodeNumber}`} value={`${episode.seasonNumber}:${episode.episodeNumber}`}>S{episode.seasonNumber} E{episode.episodeNumber} · {episode.episodeName}</option>)}</select></label> : null}
    <button className={styles.retentionSwitch} type="button" role="switch" aria-checked={Boolean(saved)} aria-label={`Save ${label} to TorBox`} aria-busy={busy || supported && !status && !failed} disabled={busy || !status || !supported || !saved && !status.capacity} onClick={() => void toggle()}>
      <span className={styles.settingIcon} aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M6 18h12a4 4 0 0 0 0-8 6 6 0 0 0-11.6-1A4.5 4.5 0 0 0 6 18Z"/><path d="m9 13 2 2 4-4"/></svg></span>
      <span className={styles.settingCopy}><strong>Save to TorBox</strong><small>{!supported ? "Choose an episode to save." : !status ? failed ? "Storage check unavailable." : "Checking AirLock storage…" : saved ? `Protected in AirLock · ${bytes(saved.size)}${status.saved.length > 1 ? ` · ${status.saved.length} saved torrents` : ""}` : !status.capacity ? "AirLock allowance unavailable for this TorBox account." : "Retain a copy in TorBox AirLock and prefer it for playback."}</small></span>
      <span className={styles.switchTrack} aria-hidden="true"><span /></span>
    </button>
    {status ? <small className={styles.airlockInfo}>{saved?.name ?? status.candidate?.name}{saved || status.candidate ? <br /> : null}Full torrent: {bytes((saved ?? status.candidate)?.size ?? null)}. AirLock: {bytes(status.used)} / {bytes(status.capacity)} used.<br />Saving or releasing affects the entire torrent, including other episodes in a pack.</small> : null}
    {message ? <small className={styles.airlockInfo} role="status">{message}</small> : null}
    <button className={styles.removeLocal} disabled={busy} type="button" onClick={() => setReload(value => value + 1)}>{failed ? "Retry storage check" : "Refresh storage status"}</button>
  </div>;
  if (!compact) return controls;
  return <div className={actionStyles.airlockHost}>
    <button className={actionStyles.iconButton} data-title-icon="torbox" type="button" title={storageSummary} aria-label={`TorBox save controls for ${label}`} aria-pressed={Boolean(saved)} aria-describedby={descriptionId} aria-haspopup="dialog" aria-expanded={open} aria-busy={busy} onMouseEnter={() => setInspected(true)} onFocus={() => setInspected(true)} onClick={() => { setInspected(true); setOpen(true); }}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M6 18h12a4 4 0 0 0 0-8 6 6 0 0 0-11.6-1A4.5 4.5 0 0 0 6 18Z"/><path d="m9 13 2 2 4-4"/></svg></button>
    <span id={descriptionId} className={actionStyles.screenReader}>{storageSummary}</span>
    <dialog ref={dialog} className={actionStyles.airlockDialog} aria-labelledby={`${descriptionId}-heading`} onClose={() => setOpen(false)}>
      <div className={actionStyles.dialogHeading}><h2 id={`${descriptionId}-heading`}>Save to TorBox</h2><button type="button" aria-label="Close TorBox controls" onClick={() => setOpen(false)}>×</button></div>
      {controls}
    </dialog>
  </div>;
}

async function request(body: object, signal: AbortSignal): Promise<Status> {
  const response = await fetch("/api/v1/library/airlock", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal, cache: "no-store" });
  const payload = await response.json() as Status & { detail?: string };
  if (!response.ok) throw Error(payload.detail || "TorBox storage request failed.");
  return payload;
}
function bytes(value: number | null) { return value === null ? "size pending" : `${(value / 1024 ** 3).toLocaleString(undefined, { maximumFractionDigits: 2 })} GiB`; }
function delay(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const cancel = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", cancel); resolve(); }, 3000);
    signal.addEventListener("abort", cancel, { once: true });
  });
}
