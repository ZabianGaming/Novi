"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import type { SearchProviderStatus } from "@/modules/indexers/search";
import { EDITIONS, type Edition, type SavedMediaVersion, type SavedMediaLibrary } from "@/modules/acquisition/saved-media-types";
import { useModalDialog } from "../use-modal-dialog";
import { TitleIdentity } from "./version-manager-title";
import { FileReview, TorrentDetails } from "./version-manager-panels";
import { emptyDraft, selectTorrent, suggestedLabel, defaultVersionKey, libraryDefaultKey, selectedMappings, draftError, editionNames, mediaBytes, mediaRequest, savedVersionsEndpoint as api,
  type AccountTorrent, type InspectedTorrent, type EpisodeMapping, type ReleaseCandidate, type VersionDraft } from "./saved-media-workflow";
import styles from "./saved-media.module.css";

type View = "saved" | "add" | "review" | "details";
export function VersionManager({ title, open, initialPack, onClose, onMapAnother }: { title: CatalogItem; open: boolean; initialPack: InspectedTorrent | null; onClose: () => void; onMapAnother?: (torrent: InspectedTorrent) => void }) {
  const dialog = useRef<HTMLDialogElement>(null), body = useRef<HTMLDivElement>(null), lock = useRef(false);
  const outsidePointer = useRef(false), keepEditing = useRef<HTMLButtonElement>(null);
  const headingId = useId();
  const closeHeadingId = useId();
  const [closeChoice, setCloseChoice] = useState(false);
  const [airlockPending, setAirlockPending] = useState<{ id: number; protect: boolean } | null>(null);
  const [view, setView] = useState<View>(initialPack ? "review" : "saved");
  const [draft, setDraft] = useState<VersionDraft>(() => initialPack ? selectTorrent(emptyDraft(), initialPack, true) : emptyDraft());
  const [versions, setVersions] = useState<SavedMediaVersion[]>([]), [defaultEdition, setDefaultEdition] = useState<Edition | null>(null), [truncated, setTruncated] = useState(false);
  const [loaded, setLoaded] = useState(false), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  const preferenceBaseline = useRef("automatic");
  const [savedPreference, setSavedPreference] = useState("automatic");
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [preference, setPreference] = useState("automatic");
  const [accountQuery, setAccountQuery] = useState(""), [account, setAccount] = useState<AccountTorrent[]>([]), [page, setPage] = useState(0), [total, setTotal] = useState(0), [accountSearched, setAccountSearched] = useState(false);
  const [magnet, setMagnet] = useState(""), [releases, setReleases] = useState<ReleaseCandidate[]>([]), [releaseSearched, setReleaseSearched] = useState(false), [failures, setFailures] = useState(0), [checkedAt, setCheckedAt] = useState("");
  const [searchInfo, setSearchInfo] = useState<{ providers: SearchProviderStatus[]; oldestResultAt: number | null; staleResults: boolean; temporaryCache: boolean } | null>(null);
  const [details, setDetails] = useState<{ torrent: InspectedTorrent; total: number; usage: { used: number | null; capacity: number | null } } | null>(null);
  const [imported, setImported] = useState(false), [lastPack, setLastPack] = useState<InspectedTorrent | null>(null);
  const target = { mediaType: title.mediaType, tvdbId: title.tvdbId }, movie = title.mediaType === "movie";
  const targetQuery = `mediaType=${title.mediaType}&tvdbId=${title.tvdbId}`;
  useModalDialog(dialog, open);
  const acceptLibrary = useCallback((result: SavedMediaLibrary, resetPreference = false) => {
    const next = libraryDefaultKey(result, title.mediaType === "movie"), previous = preferenceBaseline.current;
    setVersions(result.versions); setDefaultEdition(result.defaultEdition); setSavedPreference(next);
    setPreference(current => resetPreference || current === previous ? next : current); preferenceBaseline.current = next;
    setTruncated(result.truncated); setLoaded(true);
  }, [title.mediaType]);
  async function refreshVersions(resetPreference = false) { acceptLibrary(await mediaRequest<SavedMediaLibrary>(`${api}?${targetQuery}`), resetPreference); }
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void mediaRequest<SavedMediaLibrary>(`${api}?${targetQuery}`, undefined, controller.signal)
      .then(result => { if (!controller.signal.aborted) acceptLibrary(result); })
      .catch(error => { if (!controller.signal.aborted) setError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, targetQuery, acceptLibrary]);
  useEffect(() => { body.current?.scrollTo({ top: 0 }); body.current?.focus({ preventScroll: true }); }, [view, draft.stage]);
  const hasVersionDraft = Boolean(draft.torrent || draft.labelEdited || magnet || draft.edition !== "unknown");
  const dirty = hasVersionDraft || preference !== savedPreference;
  const canSave = hasVersionDraft ? Boolean(draft.torrent) && !draftError(draft, movie) : preference !== savedPreference;
  useEffect(() => {
    if (!open || !dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn);
  }, [open, dirty]);
  useEffect(() => { if (closeChoice) keepEditing.current?.focus(); else body.current?.focus({ preventScroll: true }); }, [closeChoice]);
  async function run(action: () => Promise<void>) {
    if (lock.current) return false; lock.current = true; setBusy(true); setError(""); setNotice("");
    try { await action(); return true; } catch (error) { setError(error instanceof Error ? error.message : "This operation failed."); return false; }
    finally { lock.current = false; setBusy(false); }
  }
  function finishClose() {
    setCloseChoice(false); setDraft(emptyDraft()); setMagnet(""); setPreference(savedPreference); setImported(false); setView("saved"); setError(""); setNotice(""); setLoaded(false); setLoading(true); onClose();
  }
  function close() {
    if (lock.current || closeChoice) return;
    if (dirty) setCloseChoice(true); else finishClose();
  }
  function isOutside(event: { target: EventTarget | null; currentTarget: HTMLDialogElement; clientX: number; clientY: number }) {
    if (event.target !== event.currentTarget) return false;
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
  }
  async function writeDefault(selection: string) {
    if (selection.startsWith("edition:")) await mediaRequest(api, { ...target, action: "default", edition: selection.slice(8) });
    else {
      const selected = versions.find(version => defaultVersionKey(version, movie) === selection);
      if (selection !== "automatic" && !selected) throw new Error("Refresh the list and choose an available default version.");
      await mediaRequest(api, { ...target, action: "default", versionId: selected?.id ?? null });
    }
  }
  async function saveChanges() {
    if (hasVersionDraft) return save();
    if (preference === savedPreference) return false;
    return run(async () => { await writeDefault(preference); await refreshVersions(true); setNotice("Changes saved."); });
  }
  async function saveAndClose() {
    setCloseChoice(false);
    if (await saveChanges()) finishClose();
  }
  function add() { setView("add"); setError(""); }
  function changeEdition(edition: Edition) {
    setDraft(old => ({ ...old, edition, label: old.labelEdited ? old.label : suggestedLabel(edition, old.torrent?.files.find(file => file.id === old.fileId)?.name) }));
    // Existing results belonged to a different edition query. Retain manual magnet/account input.
    setReleases([]); setReleaseSearched(false); setFailures(0); setCheckedAt(""); setSearchInfo(null);
  }
  async function searchReleases(force = false) {
    await run(async () => {
      const result = await mediaRequest<{ results: ReleaseCandidate[]; failedProviders: number; providers?: SearchProviderStatus[]; oldestResultAt?: number | null; staleResults?: boolean; temporaryCache?: boolean }>(`${api}?mode=search&${targetQuery}&edition=${draft.edition}${force ? "&refresh=1" : ""}`);
      setReleases(result.results); setFailures(result.failedProviders); setCheckedAt(new Date().toLocaleTimeString()); setReleaseSearched(true);
      setSearchInfo({ providers: result.providers ?? [], oldestResultAt: result.oldestResultAt ?? null, staleResults: result.staleResults ?? false, temporaryCache: result.temporaryCache ?? false });
    });
  }
  async function inspect(id: number, editing: boolean) {
    const result = await mediaRequest<NonNullable<typeof details>>(`${api}?mode=files&torrentId=${id}`);
    setDetails(result);
    if (editing) {
      const needsMatches = !movie && result.torrent.ready && (draft.torrent?.hash !== result.torrent.hash || !draft.episodeMatchesLoaded);
      setDraft(old => selectTorrent(old, result.torrent, movie)); setView("review");
      if (needsMatches) await loadEpisodeMatches(id);
    }
    else setView("details");
  }
  async function loadEpisodeMatches(id: number) {
    const result = await mediaRequest<{ mappings: EpisodeMapping[]; totalEpisodes: number }>(`${api}?mode=suggest&${targetQuery}&torrentId=${id}`);
    setDraft(old => old.torrent?.id === id ? { ...old, mappings: result.mappings, episodeMatchesLoaded: true } : old);
    setNotice(result.totalEpisodes > 500 ? "Only the first 500 aired catalog episodes are loaded. Later episodes are not included in this review." : "");
  }
  async function importMagnet(value: string) {
    const result = await mediaRequest<{ torrentId: number | null; ready: boolean; detail: string }>(api, { action: "import", magnet: value });
    setImported(true); setNotice("");
    if (result.torrentId) await inspect(result.torrentId, true);
    else setNotice(`${result.detail} Use My TorBox to find the imported torrent when it appears.`);
  }
  async function browse(nextPage = 0) {
    const result = await mediaRequest<{ downloads: AccountTorrent[]; total: number }>(`${api}?mode=account&q=${encodeURIComponent(accountQuery)}&page=${nextPage}`);
    setAccount(result.downloads); setTotal(result.total); setPage(nextPage); setAccountSearched(true);
  }
  async function save() {
    const message = draftError(draft, movie); if (message) { setError(message); return false; }
    return run(async () => {
      if (!draft.mappingSaved) {
        await mediaRequest(api, { ...target, action: "save", torrentId: draft.torrent!.id, edition: draft.edition, label: draft.label.trim(),
          makeDefault: preference === "draft", mappings: selectedMappings(draft, movie) });
        setDraft(old => ({ ...old, mappingSaved: true }));
      }
      try {
        if (preference === "draft" && draft.mappingSaved) {
          const library = await mediaRequest<SavedMediaLibrary>(`${api}?${targetQuery}`);
          const selected = library.versions.find(version => version.hash === draft.torrent!.hash && version.edition === draft.edition
            && (!movie || version.file_path === draft.torrent!.files.find(file => file.id === draft.fileId)?.name));
          if (!selected) throw new Error("Saved mapping could not be found.");
          await mediaRequest(api, { ...target, action: "default", versionId: selected.id });
        } else if (preference !== "draft" && preference !== savedPreference) await writeDefault(preference);
      } catch (error) { throw new Error(`Version saved, but the default version could not be updated. Save again to retry. ${error instanceof Error ? error.message : ""}`); }
      try { await refreshVersions(true); } catch { throw new Error("Changes saved, but the list could not refresh. Save again to refresh; files will not be saved twice."); }
      setLastPack(draft.torrent); setDraft(emptyDraft()); setMagnet(""); setImported(false); setView("saved");
      setNotice("Changes saved.");
    });
  }
  async function protect() {
    if (!details) return;
    const torrent = details.torrent;
    const pending = airlockPending?.id === torrent.id ? airlockPending : null;
    const desired = pending ? pending.protect : !torrent.airlocked;
    if (!pending && !window.confirm(`${torrent.airlocked ? "Release protection for" : "Protect"} the entire torrent (${mediaBytes(torrent.size)})? This affects all files, including ${details.total} saved mappings here and any other use of this shared TorBox account.`)) return;
    await run(async () => {
      const result = await mediaRequest<{ pending: boolean; airlocked: boolean }>(api, { action: "airlock", torrentId: torrent.id, protect: desired });
      setAirlockPending(result.pending ? { id: torrent.id, protect: desired } : null);
      setDetails(old => old ? { ...old, torrent: { ...old.torrent, airlocked: result.airlocked } } : old);
      setDraft(old => old.torrent?.id === torrent.id ? { ...old, torrent: { ...old.torrent, airlocked: result.airlocked } } : old);
      setNotice(result.pending ? "TorBox accepted the protection change. Use Check AirLock status to confirm; it is still pending." : "TorBox confirmed the protection change. Default version is unchanged.");
    });
  }
  const defaultOptions = [...new Map(versions.map(version => [defaultVersionKey(version, movie), version])).entries()];
  const defaultControl = <label>Default version<select disabled={busy || !loaded} value={preference} onChange={event => setPreference(event.target.value)}>
    <option value="automatic">{movie ? "Automatic (standard / theatrical)" : "Automatic"}</option>
    {savedPreference.startsWith("edition:") && <option value={savedPreference}>{editionNames[defaultEdition!]} (edition default)</option>}
    {!savedPreference.startsWith("edition:") && savedPreference !== "automatic" && !defaultOptions.some(([key]) => key === savedPreference) && <option value={savedPreference} disabled>Saved default (unavailable in this list)</option>}
    {defaultOptions.map(([key, version]) => <option key={key} value={key} title={version.file_path}>{version.label}</option>)}
    {draft.torrent && <option value="draft" disabled={Boolean(draftError(draft, movie))}>{draft.label || "New version"}</option>}
  </select></label>;
  const savedSeasons = [...new Set(versions.map(version => version.season))].sort((a, b) => a - b);
  const savedRows = new Map(versions.map(version => [version.id, <li className={styles.savedRow} key={version.id}><div><strong>{version.label}</strong><small className={styles.savedFilename}>{version.file_path}</small><span>{editionNames[version.edition]} &middot; {mediaBytes(version.file_size)}{movie ? "" : ` \u00b7 S${version.season} E${version.episode}`}</span>{defaultVersionKey(version, movie) === savedPreference && <span className={styles.preferenceMark}>Default version</span>}</div><button type="button" disabled={busy} onClick={() => void run(() => inspect(version.torrent_id, false))}>Torrent details</button><button type="button" disabled={busy} onClick={() => { if (window.confirm("Remove this mapping? The torrent, its protection and other mappings stay in place.")) void run(async () => { await mediaRequest(api, { ...target, action: "remove", id: version.id }); await refreshVersions(); setNotice("Removed this mapping."); }); }}>Remove</button></li>]));
  const fileCount = selectedMappings(draft, movie).length;
  return <dialog ref={dialog} className={`${styles.workspace} ${styles.manager}`} aria-labelledby={headingId} onPointerDown={event => { outsidePointer.current = isOutside(event); }} onPointerUp={event => { if (outsidePointer.current && isOutside(event)) close(); outsidePointer.current = false; }} onCancel={event => { event.preventDefault(); if (closeChoice) { setCloseChoice(false); body.current?.focus(); } else close(); }} onClose={() => { if (open) onClose(); }}>
    <header className={styles.workspaceHeader}><div><h2 id={headingId}>Version manager</h2><TitleIdentity title={title} /></div><button type="button" aria-label="Close version manager" disabled={busy || closeChoice} onClick={close}><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" fill="none" stroke="currentColor" strokeWidth="2" /></svg></button></header>
    <div className={styles.workspaceBody} inert={closeChoice}>
      <nav className={styles.sidebar} aria-label="Version manager sections">{([["saved", "Saved versions"], ["add", "Add version"], ["review", "Review and save"], ["details", "Torrent details"]] as Array<[View, string]>).map(([id, name]) => <button type="button" key={id} aria-current={view === id ? "page" : undefined} disabled={busy || !loaded && id !== "saved" || id === "review" && !draft.torrent || id === "details" && !details} onClick={() => { setView(id); setError(""); }}>{name}</button>)}</nav>
      <div ref={body} tabIndex={-1} className={styles.workspaceContent}>
        {error && <p className={styles.error} role="alert">{error}</p>}{notice && <p className={styles.notice} role="status">{notice}</p>}
        {busy && <p className={styles.help} role="status">Processing request...</p>}
        {view === "saved" && <><div className={styles.defaultVersionBar}>{defaultControl}<button type="button" disabled={busy || !loaded} onClick={add}>Add version</button></div>
          <div className={styles.heading}><h3>Saved versions ({versions.length}{truncated ? "+" : ""})</h3><button type="button" disabled={busy} onClick={() => void run(() => refreshVersions())}>Refresh versions</button></div>
          {loading ? <p role="status">Loading saved versions...</p> : !versions.length ? <p>No versions saved. Novi will continue selecting releases automatically{defaultEdition ? " using the current edition preference" : ""}.</p> : movie ? <ul className={styles.versionList}>{[...savedRows.values()]}</ul> : <div className={styles.savedSeasons}>{savedSeasons.map(season => {
            const rows = versions.filter(version => version.season === season).sort((a, b) => a.episode - b.episode || a.label.localeCompare(b.label));
            const episodes = new Set(rows.map(version => version.episode)).size;
            return <details key={season} className={styles.seasonGroup}><summary>{season === 0 ? "Specials" : `Season ${season}`} <span>{episodes} {episodes === 1 ? "episode" : "episodes"} &middot; {rows.length} {rows.length === 1 ? "version" : "versions"}</span></summary><ul className={styles.versionList}>{rows.map(row => savedRows.get(row.id))}</ul></details>;
          })}</div>}
          {truncated && <p>Showing the first 500 mappings. Additional episodes remain saved.</p>}
          {movie && lastPack && onMapAnother && <button type="button" disabled={busy} onClick={() => onMapAnother?.(lastPack)}>Map another movie from this torrent</button>}
        </>}
        {view === "details" && details && <><h3>Torrent details</h3><p className={styles.releaseName}>{details.torrent.name}</p><TorrentDetails details={details} pending={airlockPending?.id === details.torrent.id} busy={busy} onProtect={() => void protect()} onRefresh={() => void run(() => inspect(details.torrent.id, false))} /></>}
        {view === "add" && <>
          <h3>Add version</h3>
          <>
            <label>Edition you want to save<select disabled={busy} value={draft.edition} onChange={event => changeEdition(event.target.value as Edition)}>{EDITIONS.map(value => <option key={value} value={value}>{editionNames[value]}</option>)}</select></label><p className={styles.help}>This is your intended cut. Review the actual files before saving; a search label does not verify the edition.</p>
            <div className={styles.sourceMethods} role="group" aria-label="Release source">{([["search", "Search releases"], ["magnet", "Paste magnet"], ["account", "My TorBox"]] as const).map(([method, name]) => <button type="button" key={method} aria-pressed={draft.method === method} disabled={busy} onClick={() => setDraft(old => ({ ...old, method }))}>{name}<small>{method === "search" ? "Find release candidates" : method === "magnet" ? "Use a known magnet" : "Choose an account download"}</small></button>)}</div>
            {draft.method === "search" && <><p>Search configured indexers for <strong>{title.name}</strong> &middot; {editionNames[draft.edition]}.</p><button type="button" disabled={busy} onClick={() => void searchReleases()}>Search releases</button>{releaseSearched && <button type="button" disabled={busy} title="Refresh when results are at least one minute old; provider cooldowns still apply." onClick={() => void searchReleases(true)}>Refresh results</button>}

              {releaseSearched && <p>{releases.length} magnet candidates{searchInfo?.oldestResultAt ? ` \u00b7 Search results from ${new Date(searchInfo.oldestResultAt).toLocaleTimeString()}` : ""} &middot; TorBox cache checked at {checkedAt}{searchInfo?.staleResults ? ". Using older results while providers are unavailable." : ""}</p>}{releaseSearched && !releases.length && <p>No magnet candidates found. Try another source method.</p>}
              <ul className={styles.candidates}>{releases.map(release => <li key={release.hash} data-selected={draft.torrent?.hash === release.hash}><div><strong>{release.name}</strong><span>{mediaBytes(release.size)} &middot; {editionNames[release.edition]} &middot; {release.cached ? "Cached when checked" : "Not cached when checked"}</span></div><button type="button" disabled={busy || !release.cached} onClick={() => void run(() => importMagnet(release.magnet))}>Add to TorBox and inspect</button></li>)}</ul>
            </>}
            {draft.method === "magnet" && <form onSubmit={event => { event.preventDefault(); void run(() => importMagnet(magnet)); }}><label>Magnet URI<input required maxLength={8192} value={magnet} onChange={event => setMagnet(event.target.value)} placeholder="magnet:?xt=urn:btih:..." /></label><p className={styles.help}>Cached imports only. Existing torrents are reused by hash. Importing changes your TorBox account before you save a version.</p><button disabled={busy}>Add to TorBox and inspect</button></form>}
            {draft.method === "account" && <><form className={styles.inline} onSubmit={event => { event.preventDefault(); void run(() => browse()); }}><label>Search your TorBox downloads<input value={accountQuery} maxLength={150} onChange={event => setAccountQuery(event.target.value)} /></label><button disabled={busy}>Browse account torrents</button></form><p className={styles.help}>Leave the search blank to list all account torrents. This does not search TorBox&apos;s shared cache.</p>{accountSearched && !account.length && <p>No matching account torrents. Change the search or refresh after an import.</p>}<ul className={styles.candidates}>{account.map(item => <li key={item.id} data-selected={draft.torrent?.id === item.id}><div><strong>{item.name}</strong><span>{mediaBytes(item.size)} &middot; {item.ready ? "Ready" : "Preparing"}{item.airlocked ? " \u00b7 AirLock protected" : ""}</span></div><button type="button" disabled={busy} onClick={() => void run(() => inspect(item.id, true))}>Inspect files</button></li>)}</ul>{total > 50 && <div className={styles.inline}><button type="button" disabled={busy || page === 0} onClick={() => void run(() => browse(page - 1))}>Previous torrents</button><span>{page * 50 + 1}-{Math.min(total, page * 50 + 50)} of {total}</span><button type="button" disabled={busy || (page + 1) * 50 >= total} onClick={() => void run(() => browse(page + 1))}>Next torrents</button></div>}</>}
          </>
          {(failures > 0 || Boolean(searchInfo?.temporaryCache)) && <details className={styles.providerNotice}><summary>{failures > 0 ? `${failures} search provider(s) did not respond successfully` : "Search cache diagnostics"}</summary>
            {failures > 0 && <p>Results may be incomplete. Refresh respects provider cooldowns and a minimum one-minute interval.</p>}
            <ul>{searchInfo?.providers.filter(provider => provider.status !== "ok").map(provider => <li key={provider.id}>{provider.name}: {provider.reason}{provider.retryAt ? ` Retry after ${new Date(provider.retryAt).toLocaleTimeString()}.` : ""}</li>)}</ul>
            {searchInfo?.temporaryCache && <p>Shared search caching is unavailable; temporary caching is active.</p>}
          </details>}
        </>}
        {view === "review" && draft.torrent && <><FileReview key={draft.torrent?.hash} draft={draft} movie={movie} busy={busy || draft.mappingSaved} onChange={setDraft} onRefresh={() => draft.torrent && void run(() => inspect(draft.torrent!.id, true))} onSuggest={() => draft.torrent && void run(() => loadEpisodeMatches(draft.torrent!.id))} />
<h4>What will be saved</h4><dl className={styles.summary}><dt>Title</dt><dd>{title.name}</dd>{movie && <><dt>Edition</dt><dd>{editionNames[draft.edition]}</dd></>}<dt>Version label</dt><dd>{draft.label}</dd><dt>Torrent</dt><dd>{draft.torrent?.name}</dd><dt>Files</dt><dd>{movie ? draft.torrent?.files.find(file => file.id === draft.fileId)?.name : `${fileCount} episode file${fileCount === 1 ? "" : "s"} selected to save`}</dd></dl>
            {defaultControl}
            {details && draft.torrent?.id === details.torrent.id ? <TorrentDetails details={details} pending={airlockPending?.id === details.torrent.id} busy={busy} onProtect={() => void protect()} /> : <button type="button" disabled={busy} onClick={() => draft.torrent && void run(() => inspect(draft.torrent!.id, false))}>Load AirLock status</button>}
            <p className={styles.help}>Save records your file selections and default version. AirLock changes are applied separately.</p>
        </>}
      </div>
    </div>
    <footer className={styles.workspaceFooter} inert={closeChoice}><div>{view === "review" && !draft.mappingSaved && <button type="button" disabled={busy} onClick={add}>Back to Add version</button>}</div><div>
      {view === "add" && draft.torrent && <button type="button" disabled={busy} onClick={() => setView("review")}>Review selected torrent</button>}
      <button type="button" className={styles.primaryButton} disabled={busy || !loaded || !canSave} onClick={() => void saveChanges()}>Save</button>
    </div></footer>
    {closeChoice && <div className={styles.closeOverlay}><div role="alertdialog" aria-modal="true" aria-labelledby={closeHeadingId} className={styles.closePrompt}>
      <h3 id={closeHeadingId}>Save changes before closing?</h3><p>{draft.mappingSaved ? "The files are already saved. Save again to finish applying your changes." : "Save your changes, discard the draft, or keep editing."}</p>
      {imported && <p className={styles.help}>Imported torrents remain in TorBox. Discarding does not undo imports or AirLock changes already applied.</p>}
      {!canSave && <p className={styles.help}>Finish selecting a ready file and label before saving.</p>}
      <div className={styles.inline}><button ref={keepEditing} type="button" disabled={busy} onClick={() => { setCloseChoice(false); body.current?.focus(); }}>Keep editing</button><button type="button" disabled={busy} onClick={finishClose}>Discard changes</button><button type="button" className={styles.primaryButton} disabled={busy || !canSave} onClick={() => void saveAndClose()}>Save and close</button></div>
    </div></div>}
  </dialog>;
}
