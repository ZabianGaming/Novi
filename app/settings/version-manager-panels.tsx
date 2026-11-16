"use client";
import { useId, useState, type Dispatch, type SetStateAction } from "react";
import { mediaBytes, suggestedLabel, type InspectedTorrent, type VersionDraft } from "./saved-media-workflow";
import styles from "./saved-media.module.css";

export function FileReview({ draft, movie, busy, onChange, onRefresh, onSuggest }: { draft: VersionDraft; movie: boolean; busy: boolean; onChange: Dispatch<SetStateAction<VersionDraft>>; onRefresh: () => void; onSuggest: () => void }) {
  const [page, setPage] = useState(0);
  const torrent = draft.torrent;
  if (!torrent) return <p>Select a torrent to inspect its files.</p>;
  const selectFile = (fileId: number) => onChange(old => ({ ...old, fileId, label: old.labelEdited ? old.label : suggestedLabel(old.edition, torrent.files.find(file => file.id === fileId)?.name) }));
  return <div>
    {!torrent.ready && <button type="button" disabled={busy} onClick={onRefresh}>Refresh torrent status</button>}
    {!torrent.ready && <p role="status">TorBox is still preparing this torrent. Refresh when it is ready. No version has been saved.</p>}
    {!torrent.files.length && <p>No supported video files are available. Wait for preparation or choose another torrent.</p>}
    <fieldset disabled={busy || !torrent.ready} className={styles.fields}>
      <label>Version label<input required maxLength={120} value={draft.label} onChange={event => onChange(old => ({ ...old, label: event.target.value, labelEdited: true }))} /></label>
      <p className={styles.help}>Confirm the intended movie or episodes and edition before saving.</p>
      {movie && torrent.files.length === 1 ? <div className={styles.selectedFile}><strong>{draft.fileId === torrent.files[0].id ? "Selected movie file" : "Review movie file"}</strong><p>{torrent.files[0].name}</p><small>{mediaBytes(torrent.files[0].size)} &middot; one video file selected</small>{draft.fileId !== torrent.files[0].id && <button type="button" onClick={() => selectFile(torrent.files[0].id)}>Select this file</button>}</div> : movie ? <fieldset className={styles.fileChoices}><legend>Choose the complete movie file</legend>{torrent.files.map(file => <label key={file.id}><input type="radio" name="movie-file" checked={draft.fileId === file.id} onChange={() => selectFile(file.id)} /><span>{file.name}<small>{mediaBytes(file.size)}</small></span></label>)}</fieldset> : <>
        <button type="button" onClick={onSuggest}>Match aired episodes for review</button><p>{draft.mappings.filter(row => row.fileId !== null).length} / {draft.mappings.length} episodes selected. Missing and future episodes use automatic search.</p>
        <div className={styles.mappingList}>{draft.mappings.slice(page * 20, page * 20 + 20).map((mapping, offset) => <label key={`${mapping.season}:${mapping.episode}`}>S{mapping.season} E{mapping.episode} &middot; {mapping.name}<select value={mapping.fileId ?? ""} onChange={event => onChange(old => ({ ...old, mappings: old.mappings.map((row, i) => i === page * 20 + offset ? { ...row, fileId: event.target.value === "" ? null : Number(event.target.value) } : row) }))}><option value="">Leave to automatic selection</option>{torrent.files.map(file => <option key={file.id} value={file.id}>{file.name} &middot; {mediaBytes(file.size)}</option>)}</select></label>)}</div>
        {draft.mappings.length > 20 && <div className={styles.inline}><button type="button" disabled={page === 0} onClick={() => setPage(value => value - 1)}>Previous episodes</button><span>{page * 20 + 1}-{Math.min(draft.mappings.length, page * 20 + 20)} of {draft.mappings.length}</span><button type="button" disabled={(page + 1) * 20 >= draft.mappings.length} onClick={() => setPage(value => value + 1)}>Next episodes</button></div>}
      </>}
    </fieldset>
  </div>;
}
export function TorrentDetails({ details, pending = false, busy, onProtect }: { details: { torrent: InspectedTorrent }; pending?: boolean; busy: boolean; onProtect: () => void; onRefresh?: () => void }) {
  const [help, setHelp] = useState(false);
  const id = useId();
  return <section className={styles.airlockControl} aria-label="AirLock protection">
    <div className={styles.inline}><button type="button" disabled={busy || !details.torrent.ready} onClick={onProtect}>{pending ? "Check AirLock status" : details.torrent.airlocked ? "Remove from AirLock" : "Add to AirLock"}</button><button type="button" className={styles.helpButton} aria-label="About AirLock" aria-expanded={help} aria-controls={id} onClick={() => setHelp(value => !value)}>?</button></div>
    {help && <p id={id} className={styles.help}>AirLock protects the entire torrent, including other movies or episodes, and uses the full torrent&apos;s storage allowance. Other environments may use this shared account. Protection is separate from saving a version or choosing its Watch preference.</p>}
    {!details.torrent.ready && <p className={styles.help}>The torrent must finish preparing before it can be added to AirLock.</p>}
  </section>;
}
