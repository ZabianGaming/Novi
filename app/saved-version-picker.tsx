"use client";
import { useEffect, useRef, useState } from "react";
import { acquireWatch, contextFor, type ActionTitle, type RequestTarget } from "./acquisition-client";
import { playbackHref } from "./playback-history";
import { usePlaybackLauncher } from "./watch/playback-launcher";
import { useModalDialog } from "./use-modal-dialog";
import type { Edition, SavedMediaVersion } from "@/modules/acquisition/saved-media-types";
import styles from "./saved-version-picker.module.css";

/** Check saved mappings before offering the chooser; no indexer/discovery requests. */
export function SavedVersionPicker({ title, target, className, disabled, onMessage }: { title: ActionTitle; target: RequestTarget; className?: string; disabled?: boolean; onMessage: (message: string | null) => void }) {
  const [open, setOpen] = useState(false), [loading, setLoading] = useState(false), [error, setError] = useState("");
  const [versions, setVersions] = useState<SavedMediaVersion[]>([]);
  const [loadedTarget, setLoadedTarget] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const outsidePointer = useRef(false);
  const launcher = usePlaybackLauncher();
  useModalDialog(dialog, open);
  const season = target.seasonNumber, episode = target.episodeNumber;
  const targetKey = `${title.mediaType}:${title.tvdbId}:${season ?? ""}:${episode ?? ""}`;
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ mediaType: title.mediaType, tvdbId: String(title.tvdbId) });
    if (title.mediaType === "series") { params.set("season", String(season)); params.set("episode", String(episode)); }
    void fetch(`/api/v1/library/saved-versions?${params}`, { cache: "no-store", signal: controller.signal }).then(async response => {
      const result = await response.json() as { detail?: string; versions: SavedMediaVersion[] }; if (!response.ok) throw new Error(result.detail || "Saved versions are unavailable.");
      if (!controller.signal.aborted) { setVersions(result.versions); setLoadedTarget(targetKey); setError(""); }
    }).catch(error => { if (!controller.signal.aborted) { setError(error.message); setVersions([]); setLoadedTarget(""); } }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, title.mediaType, title.tvdbId, season, episode, targetKey]);
  function close() { dialog.current?.close(); setOpen(false); }
  function isOutside(event: { target: EventTarget | null; currentTarget: HTMLDialogElement; clientX: number; clientY: number }) {
    if (event.target !== event.currentTarget) return false;
    const bounds = event.currentTarget.getBoundingClientRect();
    return event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom;
  }
  async function play(savedVersionId: string) {
    if (!launcher) return;
    close();
    const context = contextFor(title, target);
    try { await launcher.launch(context, async (update, signal, onDeviceRegistered) => playbackHref(await acquireWatch(title, target, update, signal,
      { savedVersionId, resume: false, directOnly: true, onDeviceRegistered }), context, { resume: false }), onMessage); }
    catch (error) { onMessage(error instanceof Error ? error.message : "This version could not play."); }
  }
  return <>
    {loadedTarget === targetKey && versions.length > 0 && <button className={className} type="button" aria-label="Select version" title="Select version" aria-haspopup="dialog" aria-expanded={open} data-title-icon="versions" disabled={disabled || !launcher} onClick={() => { setLoading(true); setError(""); setOpen(true); }}><svg viewBox="465 255 600 500" aria-hidden="true" focusable="false"><image href="/icons/select-version-options.png" width="1536" height="1024" /></svg></button>}
    <dialog ref={dialog} className={styles.dialog} aria-labelledby={`versions-${title.mediaType}-${title.tvdbId}-${season ?? "movie"}-${episode ?? "movie"}`} onClose={() => setOpen(false)} onPointerDown={event => { outsidePointer.current = isOutside(event); }} onPointerUp={event => { if (outsidePointer.current && isOutside(event)) close(); outsidePointer.current = false; }}>
      <div className={styles.heading}><h2 id={`versions-${title.mediaType}-${title.tvdbId}-${season ?? "movie"}-${episode ?? "movie"}`}>Select version</h2><button type="button" aria-label="Close" onClick={close}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6" /></svg></button></div>
      {loading || loadedTarget !== targetKey && !error ? <p role="status">Loading versions...</p> : error ? <p role="alert">{error}</p> : <>
        <ul className={styles.versions}>{versions.map(version => <li key={version.id}><button type="button" className={styles.version} title={version.file_path} onClick={() => void play(version.id)}><strong>{version.label}</strong><small>{editionNames[version.edition]}{version.file_size != null ? ` \u00b7 ${(version.file_size / 1e9).toFixed(2)} GB` : ""}</small></button></li>)}</ul>
        {!versions.length && <p>No saved versions are available.</p>}
      </>}

    </dialog>
  </>;
}

const editionNames: Record<Edition, string> = { unknown: "Edition unspecified", theatrical: "Standard / theatrical", extended: "Extended", "directors-cut": "Director's cut", unrated: "Unrated" };
