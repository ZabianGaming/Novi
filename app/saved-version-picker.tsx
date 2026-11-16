"use client";
import { useEffect, useRef, useState } from "react";
import { acquireWatch, contextFor, type ActionTitle, type RequestTarget } from "./acquisition-client";
import { playbackHref } from "./playback-history";
import { usePlaybackLauncher } from "./watch/playback-launcher";
import { useModalDialog } from "./use-modal-dialog";
import { type Edition, type SavedMediaVersion } from "@/modules/acquisition/saved-media-types";
import { movieEditionChoices } from "@/modules/acquisition/movie-editions";
import styles from "./settings/saved-media.module.css";

/** Check saved mappings before offering the chooser; no indexer/discovery requests. */
export function SavedVersionPicker({ title, target, className, disabled, onMessage }: { title: ActionTitle; target: RequestTarget; className?: string; disabled?: boolean; onMessage: (message: string | null) => void }) {
  const [open, setOpen] = useState(false), [loading, setLoading] = useState(false), [error, setError] = useState("");
  const [versions, setVersions] = useState<SavedMediaVersion[]>([]);
  const [preferred, setPreferred] = useState<Edition | null>(null);
  const [loadedTarget, setLoadedTarget] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const launcher = usePlaybackLauncher();
  useModalDialog(dialog, open);
  const season = target.seasonNumber, episode = target.episodeNumber;
  const targetKey = `${title.mediaType}:${title.tvdbId}:${season ?? ""}:${episode ?? ""}`;
  const editions = movieEditionChoices(versions.map(version => version.edition));
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ mediaType: title.mediaType, tvdbId: String(title.tvdbId) });
    if (title.mediaType === "series") { params.set("season", String(season)); params.set("episode", String(episode)); }
    void fetch(`/api/v1/library/saved-versions?${params}`, { cache: "no-store", signal: controller.signal }).then(async response => {
      const result = await response.json() as { detail?: string; versions: SavedMediaVersion[]; defaultEdition: Edition | null }; if (!response.ok) throw new Error(result.detail || "Saved versions are unavailable.");
      if (!controller.signal.aborted) { setVersions(result.versions); setPreferred(result.defaultEdition); setLoadedTarget(targetKey); setError(""); }
    }).catch(error => { if (!controller.signal.aborted) { setError(error.message); setVersions([]); setLoadedTarget(""); } }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, title.mediaType, title.tvdbId, season, episode, targetKey]);
  async function play(selection: { savedVersionId: string } | { edition: Exclude<Edition, "unknown"> }) {
    if (!launcher) return;
    dialog.current?.close(); setOpen(false);
    const context = contextFor(title, target);
    try { await launcher.launch(context, async (update, signal) => playbackHref(await acquireWatch(title, target, update, signal,
      { ...selection, resume: false, directOnly: true }), context, { resume: false }), onMessage); }
    catch (error) { onMessage(error instanceof Error ? error.message : "This version could not play."); }
  }
  return <>
    {loadedTarget === targetKey && versions.length > 0 && <button className={className} type="button" disabled={disabled || !launcher} onClick={() => { setLoading(true); setError(""); setOpen(true); }}>Play version</button>}
    <dialog ref={dialog} className={`${styles.dialog} ${styles.manager}`} aria-labelledby={`versions-${title.mediaType}-${title.tvdbId}-${season ?? "movie"}-${episode ?? "movie"}`} onClose={() => setOpen(false)}>
      <div className={styles.heading}><h2 id={`versions-${title.mediaType}-${title.tvdbId}-${season ?? "movie"}-${episode ?? "movie"}`}>Play version</h2><button type="button" onClick={() => { dialog.current?.close(); setOpen(false); }}>Close</button></div>
      <p>{title.mediaType === "movie" ? "Choose an edition. Its manually saved sources take priority, then Novi searches for the same cut if needed. This does not change Preferred Edition." : "Choose an exact saved episode file."} Playback starts from the beginning.</p>
      {loading || loadedTarget !== targetKey && !error ? <p role="status">Loading versions...</p> : error ? <p role="alert">{error}</p> : <>
        {title.mediaType === "movie" && versions.length > 0 && <ul className={styles.results}>{editions.map(edition => {
          const files = versions.filter(version => version.edition === edition);
          return <li key={edition}><div className={styles.savedRow}><div><strong>{editionNames[edition]}</strong><span>{files.length ? `${files.length} manually saved source(s)` : "Search on selection; availability is not guaranteed"}{(preferred ?? "theatrical") === edition ? " - Default for Watch" : ""}</span></div><button type="button" onClick={() => void play({ edition })}>Play {editionNames[edition]}</button></div>
            {files.length > 0 && <details><summary>Choose an exact saved file</summary><ul className={styles.results}>{files.map(version => <SavedFile key={version.id} version={version} onPlay={() => void play({ savedVersionId: version.id })} />)}</ul></details>}
          </li>;
        })}</ul>}
        {title.mediaType === "movie" && !versions.length && <p>No versions are saved for this movie. Use normal Watch for automatic selection.</p>}
        {versions.some(version => title.mediaType === "series" || version.edition === "unknown") && <><h3>{title.mediaType === "movie" ? "Saved files - edition unspecified" : "Saved episode files"}</h3><ul className={styles.results}>{versions.filter(version => title.mediaType === "series" || version.edition === "unknown").map(version => <SavedFile key={version.id} version={version} onPlay={() => void play({ savedVersionId: version.id })} />)}</ul></>}
        {title.mediaType === "series" && !versions.length && <p>No manual versions saved for this episode. Use normal Watch for automatic selection.</p>}
      </>}

    </dialog>
  </>;
}

const editionNames: Record<Exclude<Edition, "unknown">, string> = { theatrical: "Standard / theatrical", extended: "Extended", "directors-cut": "Director's cut", unrated: "Unrated" };
function SavedFile({ version, onPlay }: { version: SavedMediaVersion; onPlay: () => void }) {
  return <li className={styles.savedRow}><div><strong>{version.label}</strong><small>{version.file_path}</small><span>{version.file_size ? `${(version.file_size / 1e9).toFixed(2)} GB` : "Size unknown"}</span><small>Availability and compatibility are checked on selection. Exact file playback does not substitute another source.</small></div><button type="button" onClick={onPlay}>Play this file</button></li>;
}
