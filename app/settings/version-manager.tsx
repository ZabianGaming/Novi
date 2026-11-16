"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import { EDITIONS, type Edition, type SavedMediaVersion } from "@/modules/acquisition/saved-media-types";
import { useModalDialog } from "../use-modal-dialog";
import { TitleIdentity } from "./version-manager-title";
import { FileReview, TorrentDetails } from "./version-manager-panels";
import { emptyDraft, selectTorrent, suggestedLabel, selectedMappings, draftError, editionNames, mediaBytes, mediaRequest, savedVersionsEndpoint as api,
  type AccountTorrent, type InspectedTorrent, type EpisodeMapping, type ReleaseCandidate, type VersionDraft } from "./saved-media-workflow";
import styles from "./saved-media.module.css";

type View = "saved" | "add" | "preferences" | "details";
export function VersionManager({ title, open, initialPack, onClose, onMapAnother }: { title: CatalogItem; open: boolean; initialPack: InspectedTorrent | null; onClose: () => void; onMapAnother: (torrent: InspectedTorrent) => void }) {
  const dialog = useRef<HTMLDialogElement>(null), body = useRef<HTMLDivElement>(null), lock = useRef(false);
  const headingId = useId();
  const [view, setView] = useState<View>(initialPack ? "add" : "saved");
  const [draft, setDraft] = useState<VersionDraft>(() => initialPack ? selectTorrent(emptyDraft(), initialPack, true) : emptyDraft());
  const [versions, setVersions] = useState<SavedMediaVersion[]>([]), [defaultEdition, setDefaultEdition] = useState<Edition | null>(null), [truncated, setTruncated] = useState(false);
  const [loaded, setLoaded] = useState(false), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [preference, setPreference] = useState<"automatic" | Edition>("automatic");
  const [accountQuery, setAccountQuery] = useState(""), [account, setAccount] = useState<AccountTorrent[]>([]), [page, setPage] = useState(0), [total, setTotal] = useState(0), [accountSearched, setAccountSearched] = useState(false);
  const [magnet, setMagnet] = useState(""), [releases, setReleases] = useState<ReleaseCandidate[]>([]), [releaseSearched, setReleaseSearched] = useState(false), [failures, setFailures] = useState(0), [checkedAt, setCheckedAt] = useState("");
  const [details, setDetails] = useState<{ torrent: InspectedTorrent; total: number; usage: { used: number | null; capacity: number | null } } | null>(null);
  const [imported, setImported] = useState(false), [lastPack, setLastPack] = useState<InspectedTorrent | null>(null);
  const target = { mediaType: title.mediaType, tvdbId: title.tvdbId }, movie = title.mediaType === "movie";
  const targetQuery = `mediaType=${title.mediaType}&tvdbId=${title.tvdbId}`;
  useModalDialog(dialog, open);
  const acceptLibrary = useCallback((result: { versions: SavedMediaVersion[]; defaultEdition: Edition | null; truncated: boolean }) => {
    setVersions(result.versions); setDefaultEdition(result.defaultEdition); setPreference(result.defaultEdition ?? "automatic"); setTruncated(result.truncated); setLoaded(true);
  }, []);
  async function refreshVersions() { acceptLibrary(await mediaRequest(`${api}?${targetQuery}`)); }
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void mediaRequest<{ versions: SavedMediaVersion[]; defaultEdition: Edition | null; truncated: boolean }>(`${api}?${targetQuery}`, undefined, controller.signal)
      .then(result => { if (!controller.signal.aborted) acceptLibrary(result); })
      .catch(error => { if (!controller.signal.aborted) setError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, targetQuery, acceptLibrary]);
  useEffect(() => { body.current?.scrollTo({ top: 0 }); body.current?.focus({ preventScroll: true }); }, [view, draft.stage]);
  const dirty = Boolean(draft.torrent || draft.labelEdited || magnet || draft.edition !== "unknown" || preference !== (defaultEdition ?? "automatic"));
  useEffect(() => {
    if (!open || !dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn);
  }, [open, dirty]);
  async function run(action: () => Promise<void>) {
    if (lock.current) return; lock.current = true; setBusy(true); setError(""); setNotice("");
    try { await action(); } catch (error) { setError(error instanceof Error ? error.message : "This operation failed."); }
    finally { lock.current = false; setBusy(false); }
  }
  function close() {
    if (lock.current) return;
    const message = draft.mappingSaved ? "The version is already saved. Close without finishing the Watch preference change?" : `Discard unsaved version or preference changes?${imported ? " Any imported torrent remains in TorBox." : ""}`;
    if (dirty && !window.confirm(message)) return;
    setDraft(emptyDraft()); setMagnet(""); setPreference(defaultEdition ?? "automatic"); setImported(false); setView("saved"); setError(""); setNotice(""); setLoaded(false); setLoading(true); onClose();
  }
  function add() { setView("add"); setError(""); }
  function changeEdition(edition: Edition) {
    setDraft(old => ({ ...old, edition, label: old.labelEdited ? old.label : suggestedLabel(edition, old.torrent?.files.find(file => file.id === old.fileId)?.name) }));
    // Existing results belonged to a different edition query. Retain manual magnet/account input.
    setReleases([]); setReleaseSearched(false); setFailures(0); setCheckedAt("");
  }
  async function inspect(id: number, editing: boolean) {
    const result = await mediaRequest<NonNullable<typeof details>>(`${api}?mode=files&torrentId=${id}`);
    setDetails(result);
    if (editing) setDraft(old => selectTorrent(old, result.torrent, movie));
    else setView("details");
  }
  async function importMagnet(value: string) {
    const result = await mediaRequest<{ torrentId: number | null; ready: boolean; detail: string }>(api, { action: "import", magnet: value });
    setImported(true); setNotice(`${result.detail} Saving a version is a separate step; this torrent remains in TorBox if you close the manager.`);
    if (result.torrentId) await inspect(result.torrentId, true);
    else setNotice(`${result.detail} Use My TorBox to find the imported torrent when it appears.`);
  }
  async function browse(nextPage = 0) {
    const result = await mediaRequest<{ downloads: AccountTorrent[]; total: number }>(`${api}?mode=account&q=${encodeURIComponent(accountQuery)}&page=${nextPage}`);
    setAccount(result.downloads); setTotal(result.total); setPage(nextPage); setAccountSearched(true);
  }
  function next() {
    const message = draftError(draft, movie);
    if (message) { setError(message); return; }
    setError(""); setDraft(old => ({ ...old, stage: "review" }));
  }
  async function save() {
    const message = draftError(draft, movie); if (message) { setError(message); return; }
    await run(async () => {
      if (!draft.mappingSaved) {
        await mediaRequest(api, { ...target, action: "save", torrentId: draft.torrent!.id, edition: draft.edition, label: draft.label.trim(),
          makeDefault: draft.preference === draft.edition, mappings: selectedMappings(draft, movie) });
        setDraft(old => ({ ...old, mappingSaved: true }));
      }
      try {
        if (draft.preference !== "keep" && (draft.mappingSaved || draft.preference !== draft.edition)) await mediaRequest(api, { ...target, action: "default", edition: draft.preference === "automatic" ? null : draft.preference });
      } catch { throw new Error("Version saved, but the Watch preference could not be updated. Retry the preference change; the mapping will not be saved again."); }
      setLastPack(draft.torrent); setDraft(emptyDraft()); setMagnet(""); setImported(false); setView("saved");
      setNotice("Version saved. AirLock protection is unchanged by saving.");
      try { await refreshVersions(); } catch { setError("Version saved, but the list could not refresh. Use Refresh versions to retry."); }
    });
  }
  async function protect() {
    if (!details) return;
    const torrent = details.torrent;
    if (!window.confirm(`${torrent.airlocked ? "Release protection for" : "Protect"} the entire torrent (${mediaBytes(torrent.size)})? This affects all files, including ${details.total} saved mappings here and any other use of this shared TorBox account.`)) return;
    await run(async () => {
      const result = await mediaRequest<{ pending: boolean; airlocked: boolean }>(api, { action: "airlock", torrentId: torrent.id, protect: !torrent.airlocked });
      setDetails(old => old ? { ...old, torrent: { ...old.torrent, airlocked: result.airlocked } } : old);
      setDraft(old => old.torrent?.id === torrent.id ? { ...old, torrent: { ...old.torrent, airlocked: result.airlocked } } : old);
      setNotice(result.pending ? "TorBox accepted the protection change. Refresh torrent status to confirm; it is still pending." : "TorBox confirmed the protection change. Watch preference is unchanged.");
    });
  }
  const availableEditions = [...new Set([...versions.map(version => version.edition), ...(defaultEdition ? [defaultEdition] : []), draft.edition])];
  const fileCount = selectedMappings(draft, movie).length;
  return <dialog ref={dialog} className={`${styles.workspace} ${styles.manager}`} aria-labelledby={headingId} onCancel={event => { event.preventDefault(); close(); }} onClose={() => { if (open) onClose(); }}>
    <header className={styles.workspaceHeader}><div><h2 id={headingId}>Version manager</h2><TitleIdentity title={title} /></div><button type="button" aria-label="Close version manager" disabled={busy} onClick={close}>?</button></header>
    <div className={styles.workspaceBody}>
      <nav className={styles.sidebar} aria-label="Version manager sections">{([["saved", "Saved versions"], ["add", "Add version"], ["preferences", "Watch preference"], ...(details ? [["details", "Torrent details"]] : [])] as Array<[View, string]>).map(([id, name]) => <button type="button" key={id} aria-current={view === id ? "page" : undefined} disabled={busy || !loaded && id !== "saved"} onClick={() => { setView(id); setError(""); }}>{name}</button>)}</nav>
      <div ref={body} tabIndex={-1} className={styles.workspaceContent}>
        {error && <p className={styles.error} role="alert">{error}</p>}{notice && <p className={styles.notice} role="status">{notice}</p>}
        {busy && <p className={styles.help} role="status">Processing request?</p>}
        {view === "saved" && <><div className={styles.heading}><h3>Saved versions ({versions.length}{truncated ? "+" : ""})</h3><button type="button" disabled={busy} onClick={() => void run(refreshVersions)}>Refresh versions</button></div><p className={styles.help}>Normal Watch: {defaultEdition ? `prefer ${editionNames[defaultEdition]}` : "automatic selection"}. Saved files of a preferred edition are ranked for the playback device.</p>
          {loading ? <p role="status">Loading saved versions?</p> : !versions.length ? <p>No versions saved. Novi will continue selecting releases automatically{defaultEdition ? " using the current edition preference" : ""}.</p> : <ul className={styles.versionList}>{versions.map(version => <li className={styles.savedRow} key={version.id}><div><strong>{version.label}</strong><span>{editionNames[version.edition]} ? {mediaBytes(version.file_size)}{movie ? "" : ` ? S${version.season} E${version.episode}`}</span>{version.edition === defaultEdition && <span className={styles.preferenceMark}>Preferred edition for Watch</span>}<details><summary>Filename</summary><small>{version.file_path}</small></details></div><button type="button" disabled={busy} onClick={() => void run(() => inspect(version.torrent_id, false))}>Torrent details</button><button type="button" disabled={busy} onClick={() => { if (window.confirm("Remove this mapping? The torrent, its protection and other mappings stay in place.")) void run(async () => { await mediaRequest(api, { ...target, action: "remove", id: version.id }); await refreshVersions(); setNotice("Removed this mapping."); }); }}>Remove</button></li>)}</ul>}
          {truncated && <p>Showing the first 500 mappings. Additional episodes remain saved.</p>}
          {movie && lastPack && <button type="button" disabled={busy} onClick={() => onMapAnother(lastPack)}>Map another movie from this torrent</button>}
        </>}
        {view === "preferences" && <><h3>Normal Watch preference</h3><p>Change the preferred edition without adding a version.</p><label>Preferred edition<select disabled={busy || !loaded} value={preference} onChange={event => setPreference(event.target.value as typeof preference)}><option value="automatic">Automatic selection</option>{[...new Set([...versions.map(version => version.edition), ...(defaultEdition ? [defaultEdition] : [])])].map(value => <option key={value} value={value}>{editionNames[value]}</option>)}</select></label><FallbackExplanation /><p className={styles.help}>This affects the edition used for normal Watch, not an exact file selected through Play version. AirLock protection is independent.</p></>}
        {view === "details" && details && <TorrentDetails details={details} busy={busy} onProtect={() => void protect()} onRefresh={() => void run(() => inspect(details.torrent.id, false))} />}
        {view === "add" && <>
          <h3>Add version</h3><ol className={styles.steps}>{(["source", "files", "review"] as const).map((stage, i) => <li key={stage} aria-current={stage === draft.stage ? "step" : undefined}>{i + 1}. {stage === "source" ? "Choose source" : stage === "files" ? "Review files" : "Review and save"}</li>)}</ol>
          {draft.stage === "source" && <>
            <label>Edition you want to save<select disabled={busy} value={draft.edition} onChange={event => changeEdition(event.target.value as Edition)}>{EDITIONS.map(value => <option key={value} value={value}>{editionNames[value]}</option>)}</select></label><p className={styles.help}>This is your intended cut. Review the actual files before saving; a search label does not verify the edition.</p>
            <div className={styles.sourceMethods} role="group" aria-label="Release source">{([["search", "Search releases"], ["magnet", "Paste magnet"], ["account", "My TorBox"]] as const).map(([method, name]) => <button type="button" key={method} aria-pressed={draft.method === method} disabled={busy} onClick={() => setDraft(old => ({ ...old, method }))}>{name}<small>{method === "search" ? "Find release candidates" : method === "magnet" ? "Use a known magnet" : "Choose an account download"}</small></button>)}</div>
            {draft.method === "search" && <><p>Search configured indexers for <strong>{title.name}</strong> ? {editionNames[draft.edition]}.</p><button type="button" disabled={busy} onClick={() => void run(async () => { const result = await mediaRequest<{ results: ReleaseCandidate[]; failedProviders: number }>(`${api}?mode=search&${targetQuery}&edition=${draft.edition}`); setReleases(result.results); setFailures(result.failedProviders); setCheckedAt(new Date().toLocaleTimeString()); setReleaseSearched(true); })}>Search releases</button>
              {failures > 0 && <details className={styles.providerNotice}><summary>{failures} search provider(s) did not respond successfully</summary>Results may be incomplete. Retry the search or use a known magnet or account download.</details>}
              {releaseSearched && <p>{releases.length} magnet candidates ? cache checked at {checkedAt}</p>}{releaseSearched && !releases.length && <p>No magnet candidates found. Try another source method.</p>}
              <ul className={styles.candidates}>{releases.map(release => <li key={release.hash} data-selected={draft.torrent?.hash === release.hash}><div><strong>{release.name}</strong><span>{mediaBytes(release.size)} ? {editionNames[release.edition]} ? {release.cached ? "Cached when checked" : "Not cached when checked"}</span></div><button type="button" disabled={busy || !release.cached} onClick={() => void run(() => importMagnet(release.magnet))}>Add to TorBox and inspect</button></li>)}</ul>
            </>}
            {draft.method === "magnet" && <form onSubmit={event => { event.preventDefault(); void run(() => importMagnet(magnet)); }}><label>Magnet URI<input required maxLength={8192} value={magnet} onChange={event => setMagnet(event.target.value)} placeholder="magnet:?xt=urn:btih:?" /></label><p className={styles.help}>Cached imports only. Existing torrents are reused by hash. Importing changes your TorBox account before you save a version.</p><button disabled={busy}>Add to TorBox and inspect</button></form>}
            {draft.method === "account" && <><form className={styles.inline} onSubmit={event => { event.preventDefault(); void run(() => browse()); }}><label>Search your TorBox downloads<input value={accountQuery} maxLength={150} onChange={event => setAccountQuery(event.target.value)} /></label><button disabled={busy}>Browse account torrents</button></form><p className={styles.help}>Leave the search blank to list all account torrents. This does not search TorBox?s shared cache.</p>{accountSearched && !account.length && <p>No matching account torrents. Change the search or refresh after an import.</p>}<ul className={styles.candidates}>{account.map(item => <li key={item.id} data-selected={draft.torrent?.id === item.id}><div><strong>{item.name}</strong><span>{mediaBytes(item.size)} ? {item.ready ? "Ready" : "Preparing"}{item.airlocked ? " ? AirLock protected" : ""}</span></div><button type="button" disabled={busy} onClick={() => void run(() => inspect(item.id, true))}>Inspect files</button></li>)}</ul>{total > 50 && <div className={styles.inline}><button type="button" disabled={busy || page === 0} onClick={() => void run(() => browse(page - 1))}>Previous torrents</button><span>{page * 50 + 1}?{Math.min(total, page * 50 + 50)} of {total}</span><button type="button" disabled={busy || (page + 1) * 50 >= total} onClick={() => void run(() => browse(page + 1))}>Next torrents</button></div>}</>}
          </>}
          {draft.stage === "files" && <div className={styles.inspectionLayout}>{draft.method !== "magnet" && (draft.method === "search" ? releases.length > 0 : account.length > 0) && <aside className={styles.candidateRail}><h4>Release candidates</h4>{draft.method === "search" ? releases.map(release => <button type="button" key={release.hash} aria-pressed={draft.torrent?.hash === release.hash} disabled={busy || !release.cached} onClick={() => void run(() => importMagnet(release.magnet))}><strong>{release.name}</strong><small>{mediaBytes(release.size)} ? {release.cached ? "Cached when checked" : "Not cached when checked"}</small><span>Add to TorBox and inspect</span></button>) : account.map(item => <button type="button" key={item.id} aria-pressed={draft.torrent?.id === item.id} disabled={busy} onClick={() => void run(() => inspect(item.id, true))}><strong>{item.name}</strong><small>{mediaBytes(item.size)} ? {item.ready ? "Ready" : "Preparing"}</small><span>Inspect files</span></button>)}</aside>}<FileReview key={draft.torrent?.hash} draft={draft} movie={movie} busy={busy} onChange={setDraft} onRefresh={() => draft.torrent && void run(() => inspect(draft.torrent!.id, true))} onSuggest={() => draft.torrent && void run(async () => { const result = await mediaRequest<{ mappings: EpisodeMapping[]; totalEpisodes: number }>(`${api}?mode=suggest&${targetQuery}&torrentId=${draft.torrent!.id}`); setDraft(old => ({ ...old, mappings: result.mappings })); setNotice(`Review ${result.mappings.length} aired episodes${result.totalEpisodes > 500 ? " (first 500)" : ""}. Missing or ambiguous files remain unselected.`); })} /></div>}
          {draft.stage === "review" && <><h4>What will be saved</h4><dl className={styles.summary}><dt>Title</dt><dd>{title.name}</dd><dt>Edition</dt><dd>{editionNames[draft.edition]}</dd><dt>Version label</dt><dd>{draft.label}</dd><dt>Torrent</dt><dd>{draft.torrent?.name}</dd><dt>Files</dt><dd>{movie ? draft.torrent?.files.find(file => file.id === draft.fileId)?.name : `${fileCount} reviewed episode mappings`}</dd></dl>
            <label>After saving: normal Watch preference<select disabled={busy} value={draft.preference} onChange={event => setDraft(old => ({ ...old, preference: event.target.value as VersionDraft["preference"] }))}><option value="keep">Keep current preference ({defaultEdition ? editionNames[defaultEdition] : "automatic"})</option><option value="automatic">Use automatic selection</option>{availableEditions.map(value => <option key={value} value={value}>Prefer {editionNames[value]}</option>)}</select></label><FallbackExplanation />
            {details && draft.torrent?.id === details.torrent.id && <details className={styles.storageDetails}><summary>AirLock and torrent details</summary><TorrentDetails details={details} busy={busy} onProtect={() => void protect()} onRefresh={() => void run(() => inspect(details.torrent.id, false).then(() => setView("add")))} /></details>}
            <p className={styles.help}>Save stores the reviewed mappings and your preference choice. AirLock changes require their own explicit action above.</p>
          </>}
        </>}
      </div>
    </div>
    <footer className={styles.workspaceFooter}><div>{view === "add" && draft.stage !== "source" && !draft.mappingSaved && <button type="button" disabled={busy} onClick={() => { setError(""); setDraft(old => ({ ...old, stage: old.stage === "review" ? "files" : "source" })); }}>Back</button>}</div><div>
      {view === "saved" && <button type="button" className={styles.primaryButton} disabled={busy || !loaded} onClick={add}>Add version</button>}
      {view === "add" && draft.stage === "source" && draft.torrent && <button type="button" className={styles.primaryButton} disabled={busy} onClick={() => setDraft(old => ({ ...old, stage: "files" }))}>Continue reviewing selected torrent</button>}
      {view === "add" && draft.stage === "files" && <button type="button" className={styles.primaryButton} disabled={busy} onClick={next}>Next: review and save</button>}
      {view === "add" && draft.stage === "review" && <button type="button" className={styles.primaryButton} disabled={busy} onClick={() => void save()}>{draft.mappingSaved ? "Retry Watch preference" : "Save version"}</button>}
      {view === "preferences" && <button type="button" className={styles.primaryButton} disabled={busy || !loaded || preference === (defaultEdition ?? "automatic")} onClick={() => void run(async () => { await mediaRequest(api, { ...target, action: "default", edition: preference === "automatic" ? null : preference }); await refreshVersions(); setNotice("Watch preference saved. AirLock protection is unchanged."); })}>Save Watch preference</button>}
    </div></footer>
  </dialog>;
}
function FallbackExplanation() {
  return <p className={styles.help}>Normal Watch tries suitable saved files of the preferred edition, then searches for another source of that edition. If no matching alternate cut is found, it fails rather than silently switching cuts. Play version selects an exact saved file and reports a failure instead of substituting another version.</p>;
}
