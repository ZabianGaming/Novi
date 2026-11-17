"use client";
import { useId, useState, type Dispatch, type SetStateAction } from "react";
import { mediaBytes, suggestedLabel, type InspectedTorrent, type VersionDraft } from "./saved-media-workflow";
import styles from "./saved-media.module.css";

export function FileReview({ draft, movie, busy, onChange, onRefresh, onSuggest }: { draft: VersionDraft; movie: boolean; busy: boolean; onChange: Dispatch<SetStateAction<VersionDraft>>; onRefresh: () => void; onSuggest: () => void }) {
  const [page, setPage] = useState(0);
  const [season, setSeason] = useState<number | null>(null);
  const [showUnmatched, setShowUnmatched] = useState(false);
  const torrent = draft.torrent;
  if (!torrent) return <p>Select a torrent to inspect its files.</p>;
  const selectFile = (fileId: number) => onChange(old => ({ ...old, fileId, label: old.labelEdited ? old.label : suggestedLabel(old.edition, torrent.files.find(file => file.id === fileId)?.name) }));
  const seasons = [...new Set(draft.mappings.map(row => row.season))].sort((a, b) => a - b);
  const activeSeason = season !== null && seasons.includes(season) ? season : seasons.find(value => draft.mappings.some(row => row.season === value && row.fileId !== null)) ?? seasons[0];
  const seasonRows = draft.mappings.filter(row => row.season === activeSeason).sort((a, b) => a.episode - b.episode);
  const selected = seasonRows.filter(row => row.fileId !== null);
  const visibleRows = showUnmatched ? seasonRows : selected;
  const currentPage = Math.min(page, Math.max(0, Math.ceil(visibleRows.length / 20) - 1));
  const matchedFiles = new Set(draft.mappings.flatMap(row => row.fileId === null ? [] : [row.fileId]));
  const unmatchedFiles = torrent.files.filter(file => !matchedFiles.has(file.id)).length;
  return <div>
    {!torrent.ready && <button type="button" disabled={busy} onClick={onRefresh}>Refresh torrent status</button>}
    {!torrent.ready && <p role="status">TorBox is still preparing this torrent. Refresh when it is ready. No version has been saved.</p>}
    {!torrent.files.length && <p>No supported video files are available. Wait for preparation or choose another torrent.</p>}
    <fieldset disabled={busy || !torrent.ready} className={styles.fields}>
      <label>Version label<input required maxLength={120} value={draft.label} onChange={event => onChange(old => ({ ...old, label: event.target.value, labelEdited: true }))} /></label>
      {movie && <p className={styles.help}>Confirm the intended movie and edition before saving.</p>}
      {movie && torrent.files.length === 1 ? <div className={styles.selectedFile}><strong>{draft.fileId === torrent.files[0].id ? "Selected movie file" : "Review movie file"}</strong><p>{torrent.files[0].name}</p><small>{mediaBytes(torrent.files[0].size)} &middot; one video file selected</small>{draft.fileId !== torrent.files[0].id && <button type="button" onClick={() => selectFile(torrent.files[0].id)}>Select this file</button>}</div> : movie ? <fieldset className={styles.fileChoices}><legend>Choose the complete movie file</legend>{torrent.files.map(file => <label key={file.id}><input type="radio" name="movie-file" checked={draft.fileId === file.id} onChange={() => selectFile(file.id)} /><span>{file.name}<small>{mediaBytes(file.size)}</small></span></label>)}</fieldset> : <>
        {!draft.mappings.length ? busy ? <p role="status">Matching episode files...</p> : draft.episodeMatchesLoaded ? <p>No aired catalog episodes were found for this show.</p> : <><p>No episode matches loaded. Load the episode list to assign files.</p><button type="button" onClick={onSuggest}>Load episode matches</button></> : <>
          <p>{matchedFiles.size} of {torrent.files.length} video files have an episode match.</p>
          {unmatchedFiles > 0 && <p className={styles.help}>{unmatchedFiles} video {unmatchedFiles === 1 ? "file needs" : "files need"} an episode assignment. Open the review below to assign or leave them out.</p>}
          <details className={styles.mappingReview}><summary>Review or fix episode matches</summary>
          <div className={styles.episodeControls}><label>Season<select value={activeSeason} onChange={event => { setSeason(Number(event.target.value)); setPage(0); }}>{seasons.map(value => <option key={value} value={value}>{value === 0 ? "Specials" : `Season ${value}`}</option>)}</select></label><label className={styles.checkRow}><input type="checkbox" checked={showUnmatched} onChange={event => { setShowUnmatched(event.target.checked); setPage(0); }} />Show unmatched episodes</label></div>
          <p>{selected.length} of {seasonRows.length} episodes in this season have a selected file.</p>
          <p className={styles.help}>Filename matches are suggestions. Check the selected files before saving. Unmapped and future episodes keep automatic selection.</p>
          {!visibleRows.length && <p>No matching files for this season. Show unmatched episodes to assign files manually.</p>}
          <div className={styles.mappingList}>{visibleRows.slice(currentPage * 20, currentPage * 20 + 20).map(mapping => <label key={`${mapping.season}:${mapping.episode}`}>S{mapping.season} E{mapping.episode} &middot; {mapping.name}<select value={mapping.fileId ?? ""} onChange={event => onChange(old => ({ ...old, mappings: old.mappings.map(row => row.season === mapping.season && row.episode === mapping.episode ? { ...row, fileId: event.target.value === "" ? null : Number(event.target.value) } : row) }))}><option value="">Do not save a file for this episode</option>{torrent.files.map(file => <option key={file.id} value={file.id}>{file.name} &middot; {mediaBytes(file.size)}</option>)}</select></label>)}</div>
          {visibleRows.length > 20 && <div className={styles.inline}><button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous episodes</button><span>{currentPage * 20 + 1}-{Math.min(visibleRows.length, currentPage * 20 + 20)} of {visibleRows.length}</span><button type="button" disabled={(currentPage + 1) * 20 >= visibleRows.length} onClick={() => setPage(currentPage + 1)}>Next episodes</button></div>}
          </details>
        </>}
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
