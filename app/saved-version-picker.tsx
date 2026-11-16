"use client";
import { useEffect, useRef, useState } from "react";
import { acquireWatch, contextFor, type ActionTitle, type RequestTarget } from "./acquisition-client";
import { playbackHref } from "./playback-history";
import { usePlaybackLauncher } from "./watch/playback-launcher";
import { useModalDialog } from "./use-modal-dialog";
import type { SavedMediaVersion } from "@/modules/acquisition/saved-media-types";
import styles from "./settings/saved-media.module.css";

/** Opening the chooser reads saved mappings only; it never searches indexers. */
export function SavedVersionPicker({ title, target, className, disabled, onMessage }: { title: ActionTitle; target: RequestTarget; className?: string; disabled?: boolean; onMessage: (message: string | null) => void }) {
  const [open, setOpen] = useState(false), [loading, setLoading] = useState(false), [error, setError] = useState("");
  const [versions, setVersions] = useState<SavedMediaVersion[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const launcher = usePlaybackLauncher();
  useModalDialog(dialog, open);
  const season = target.seasonNumber, episode = target.episodeNumber;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ mediaType: title.mediaType, tvdbId: String(title.tvdbId) });
    if (title.mediaType === "series") { params.set("season", String(season)); params.set("episode", String(episode)); }
    void fetch(`/api/v1/library/saved-versions?${params}`, { cache: "no-store", signal: controller.signal }).then(async response => {
      const result = await response.json() as { detail?: string; versions: SavedMediaVersion[] }; if (!response.ok) throw new Error(result.detail || "Saved versions are unavailable."); setVersions(result.versions);
    }).catch(error => { if (!controller.signal.aborted) setError(error.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, title.mediaType, title.tvdbId, season, episode]);
  async function play(version: SavedMediaVersion) {
    if (!launcher) return;
    dialog.current?.close(); setOpen(false);
    const context = contextFor(title, target);
    try { await launcher.launch(context, async (update, signal) => playbackHref(await acquireWatch(title, target, update, signal,
      { savedVersionId: version.id, resume: false, directOnly: true }), context, { resume: false }), onMessage); }
    catch (error) { onMessage(error instanceof Error ? error.message : "This version could not play."); }
  }
  return <>
    <button className={className} type="button" disabled={disabled || !launcher} onClick={() => { setLoading(true); setError(""); setVersions([]); setOpen(true); }}>Play version</button>
    <dialog ref={dialog} className={`${styles.dialog} ${styles.manager}`} aria-labelledby={`versions-${title.mediaType}-${title.tvdbId}-${season ?? "movie"}-${episode ?? "movie"}`} onClose={() => setOpen(false)}>
      <div className={styles.heading}><h2 id={`versions-${title.mediaType}-${title.tvdbId}-${season ?? "movie"}-${episode ?? "movie"}`}>Play version</h2><button type="button" onClick={() => { dialog.current?.close(); setOpen(false); }}>Close</button></div>
      <p>Choose an exact saved file. Playback starts from the beginning; normal Watch resumes your last file.</p>
      {loading ? <p role="status">Loading versions…</p> : error ? <p role="alert">{error}</p> : !versions.length ? <p>No manual versions saved for this {title.mediaType === "movie" ? "movie" : "episode"}. Use normal Watch for automatic selection.</p> : <ul className={styles.results}>{versions.map(version => <li className={styles.savedRow} key={version.id}><div><strong>{version.label}</strong><span>{version.edition.replaceAll("-", " ")} · {version.file_size ? `${(version.file_size / 1e9).toFixed(2)} GB` : "Size unknown"}</span><small>{version.file_path}</small><small>Availability and compatibility are checked when you press Play.</small></div><button type="button" onClick={() => void play(version)}>Play</button></li>)}</ul>}
    </dialog>
  </>;
}
