"use client";
import { useState, type Dispatch, type SetStateAction } from "react";
import { editionNames, mediaBytes, suggestedLabel, type InspectedTorrent, type VersionDraft } from "./saved-media-workflow";
import styles from "./saved-media.module.css";

export function FileReview({ draft, movie, busy, onChange, onRefresh, onSuggest }: { draft: VersionDraft; movie: boolean; busy: boolean; onChange: Dispatch<SetStateAction<VersionDraft>>; onRefresh: () => void; onSuggest: () => void }) {
  const [page, setPage] = useState(0);
  const torrent = draft.torrent;
  if (!torrent) return <p>Select a torrent to inspect its files.</p>;
  const selectFile = (fileId: number) => onChange(old => ({ ...old, fileId, label: old.labelEdited ? old.label : suggestedLabel(old.edition, torrent.files.find(file => file.id === fileId)?.name) }));
  return <div>
    <h4>Review files</h4><p className={styles.releaseName}>{torrent.name}</p><p className={styles.help}>Full torrent: {mediaBytes(torrent.size)} ? {torrent.ready ? "Ready" : "Preparing"} ? {editionNames[draft.edition]}</p>
    <button type="button" disabled={busy} onClick={onRefresh}>Refresh torrent status</button>
    {!torrent.ready && <p role="status">TorBox is still preparing this torrent. Refresh when it is ready. No version has been saved.</p>}
    {!torrent.files.length && <p>No supported video files are available. Wait for preparation or choose another torrent.</p>}
    <fieldset disabled={busy || !torrent.ready} className={styles.fields}>
      <label>Version label<input required maxLength={120} value={draft.label} onChange={event => onChange(old => ({ ...old, label: event.target.value, labelEdited: true }))} /></label>
      <p className={styles.help}>Confirm the title and cut yourself. File names and sizes come from TorBox; edition and quality hints are not verified stream metadata.</p>
      {movie && torrent.files.length === 1 ? <div className={styles.selectedFile}><strong>{draft.fileId === torrent.files[0].id ? "Selected movie file" : "Review movie file"}</strong><p>{torrent.files[0].name}</p><small>{mediaBytes(torrent.files[0].size)} ? one video file found; review it before continuing</small>{draft.fileId !== torrent.files[0].id && <button type="button" onClick={() => selectFile(torrent.files[0].id)}>Select this file</button>}</div> : movie ? <fieldset className={styles.fileChoices}><legend>Choose the complete movie file</legend>{torrent.files.map(file => <label key={file.id}><input type="radio" name="movie-file" checked={draft.fileId === file.id} onChange={() => selectFile(file.id)} /><span>{file.name}<small>{mediaBytes(file.size)}</small></span></label>)}</fieldset> : <>
        <button type="button" onClick={onSuggest}>Match aired episodes for review</button><p>{draft.mappings.filter(row => row.fileId !== null).length} / {draft.mappings.length} episodes selected. Missing and future episodes use automatic search.</p>
        <div className={styles.mappingList}>{draft.mappings.slice(page * 20, page * 20 + 20).map((mapping, offset) => <label key={`${mapping.season}:${mapping.episode}`}>S{mapping.season} E{mapping.episode} ? {mapping.name}<select value={mapping.fileId ?? ""} onChange={event => onChange(old => ({ ...old, mappings: old.mappings.map((row, i) => i === page * 20 + offset ? { ...row, fileId: event.target.value === "" ? null : Number(event.target.value) } : row) }))}><option value="">Leave to automatic selection</option>{torrent.files.map(file => <option key={file.id} value={file.id}>{file.name} ? {mediaBytes(file.size)}</option>)}</select></label>)}</div>
        {draft.mappings.length > 20 && <div className={styles.inline}><button type="button" disabled={page === 0} onClick={() => setPage(value => value - 1)}>Previous episodes</button><span>{page * 20 + 1}?{Math.min(draft.mappings.length, page * 20 + 20)} of {draft.mappings.length}</span><button type="button" disabled={(page + 1) * 20 >= draft.mappings.length} onClick={() => setPage(value => value + 1)}>Next episodes</button></div>}
      </>}
    </fieldset>
  </div>;
}
export function TorrentDetails({ details, busy, onProtect, onRefresh }: { details: { torrent: InspectedTorrent; total: number; usage: { used: number | null; capacity: number | null } }; busy: boolean; onProtect: () => void; onRefresh: () => void }) {
  const { torrent, total, usage } = details;
  return <section className={styles.torrentDetails}><h4>Full shared torrent</h4><p className={styles.releaseName}>{torrent.name}</p><dl className={styles.summary}><dt>Total size</dt><dd>{mediaBytes(torrent.size)}</dd><dt>State</dt><dd>{torrent.ready ? "Ready" : "Preparing"}</dd><dt>AirLock</dt><dd>{torrent.airlocked ? "Protected" : "Not protected"}</dd><dt>Saved mappings here</dt><dd>{total}</dd><dt>Account storage</dt><dd>{mediaBytes(usage.used)} / {mediaBytes(usage.capacity)}</dd></dl>
    <p className={styles.help}>AirLock protects the entire torrent, including other movies or episodes. Other environments may also use this shared account. Protection does not change Watch preference.</p>
    <div className={styles.inline}><button type="button" disabled={busy || !torrent.ready} onClick={onProtect}>{torrent.airlocked ? "Release full-torrent protection" : "Protect full torrent in AirLock"}</button><button type="button" disabled={busy} onClick={onRefresh}>Refresh torrent status</button></div>
    <details><summary>Technical details</summary><p className={styles.releaseName}>Info hash: {torrent.hash}</p><p>Torrent ID: {torrent.id}</p></details>
  </section>;
}
