"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import { EDITIONS, type Edition, type SavedMediaSource, type SavedMediaVersion } from "@/modules/acquisition/saved-media-types";
import { editionNames, mediaBytes, mediaRequest, savedVersionsEndpoint as api } from "./saved-media-workflow";
import styles from "./saved-media.module.css";
import { VersionManager } from "./version-manager";

interface Inventory { sources: SavedMediaSource[]; total: number }
interface Members { versions: SavedMediaVersion[]; total: number }

export function AllSavedMediaSettings({ active = true }: { active?: boolean }) {
  const [query, setQuery] = useState("");
  const [request, setRequest] = useState({ query: "", page: 0, revision: 0 });
  const [data, setData] = useState<Inventory | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState("");
  const [managed, setManaged] = useState<{ title: CatalogItem; refresh: () => void } | null>(null);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void mediaRequest<Inventory>(`${api}?mode=all&q=${encodeURIComponent(request.query)}&page=${request.page}`, undefined, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        if (!result.sources.length && request.page > 0) { setRequest(old => ({ ...old, page: old.page - 1 })); return; }
        setData(result); setError("");
      }).catch(error => { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Saved links could not be loaded."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [active, request]);
  function refresh() { setLoading(true); setRequest(old => ({ ...old, revision: old.revision + 1 })); }
  function search(event: FormEvent) { event.preventDefault(); setLoading(true); setRequest(old => ({ query: query.trim(), page: 0, revision: old.revision + 1 })); }
  function page(value: number) { setLoading(true); setRequest(old => ({ ...old, page: value })); }
  async function manage(version: SavedMediaVersion, refresh: () => void) {
    const result = await mediaRequest<{ data: CatalogItem }>(`/api/v1/metadata/tvdb/title?mediaType=${version.media_type}&tvdbId=${version.tvdb_id}`);
    setManaged({ title: result.data, refresh });
  }
  return <div className={styles.manager}>
    <p className={styles.help}>All manually saved torrents, grouped by magnet. Expand a torrent to edit or remove its saved file mappings. Removing mappings keeps the TorBox download and AirLock protection.</p>
    <form className={styles.inline} onSubmit={search}><label>Search torrent name<input value={query} maxLength={120} onChange={event => setQuery(event.target.value)} /></label><button disabled={loading}>Search saved links</button><button type="button" disabled={loading} onClick={refresh}>Refresh</button></form>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {loading && <p role="status">Loading saved links...</p>}
    {data && <><p>{data.total} saved {data.total === 1 ? "torrent" : "torrents"}{request.query ? " matching this search" : ""}.</p>
      {!data.sources.length && <p>No manually saved links found.</p>}
      <div aria-busy={loading}>{data.sources.map(source => <SavedSource key={source.hash} source={source} onChanged={refresh} onManage={manage} />)}</div>
      {data.total > 25 && <div className={styles.inline}><button type="button" disabled={loading || request.page === 0} onClick={() => page(request.page - 1)}>Previous torrents</button><span>{request.page * 25 + 1}-{Math.min((request.page + 1) * 25, data.total)} of {data.total}</span><button type="button" disabled={loading || (request.page + 1) * 25 >= data.total} onClick={() => page(request.page + 1)}>Next torrents</button></div>}
    </>}
    {managed && <VersionManager key={`${managed.title.mediaType}:${managed.title.tvdbId}`} title={managed.title} open initialPack={null} onClose={() => { managed.refresh(); setManaged(null); refresh(); }} />}
  </div>;
}

export function SavedSource({ source, onChanged, onManage }: { source: SavedMediaSource; onChanged: () => void; onManage: (version: SavedMediaVersion, refresh: () => void) => Promise<void> }) {
  const [members, setMembers] = useState<Members | null>(null), [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [edit, setEdit] = useState<{ id: string; label: string; edition: Edition } | null>(null);
  const lock = useRef(false);
  async function run(action: () => Promise<void>) {
    if (lock.current) return; lock.current = true; setBusy(true); setError(""); setNotice("");
    try { await action(); } catch (error) { setError(error instanceof Error ? error.message : "This saved link could not be updated."); }
    finally { lock.current = false; setBusy(false); }
  }
  async function load(value = page) {
    const result = await mediaRequest<Members>(`${api}?mode=source-versions&hash=${source.hash}&page=${value}`);
    if (!result.versions.length && value > 0) return load(value - 1);
    setMembers(result); setPage(value);
  }
  async function mutate(body: unknown) { await mediaRequest(api, body); setEdit(null); onChanged(); await load(); }
  function remove(version: SavedMediaVersion) {
    if (window.confirm(`Remove the saved mapping for ${version.file_path}? The TorBox torrent and its protection stay in place.`)) void run(() => mutate({ action: "remove", mediaType: version.media_type, tvdbId: version.tvdb_id, id: version.id }));
  }
  return <details className={styles.sourceGroup} onToggle={event => { if (event.currentTarget.open && !members && !lock.current) void run(() => load()); }}>
    <summary><strong>{source.title}</strong><span>{mediaBytes(source.size)}</span></summary>
    {busy && <p role="status">Updating saved files...</p>}{error && <p role="alert" className={styles.error}>{error}</p>}{notice && <p role="status">{notice}</p>}
    {!members && !busy && <button type="button" onClick={() => void run(() => load())}>Load saved files</button>}
    {members && <><div className={styles.inline}><span>{members.total} saved file {members.total === 1 ? "mapping" : "mappings"}</span><button type="button" disabled={busy} onClick={() => void run(async () => { await navigator.clipboard.writeText(source.magnet); setNotice("Magnet copied."); })}>Copy magnet</button><button type="button" disabled={busy || !members.total} onClick={() => { if (window.confirm(`Remove all ${members.total} saved file mappings for this torrent? The TorBox download and AirLock protection stay in place.`)) void run(() => mutate({ action: "remove-source", hash: source.hash })); }}>Remove all saved versions</button></div>
      {!members.versions.length && <p>No saved mappings remain for this torrent.</p>}
      <ul className={styles.versionList}>{members.versions.map(version => <li className={styles.savedRow} key={version.id}>
        <div><strong>{version.media_type === "series" ? `S${version.season} E${version.episode} \u00b7 ` : ""}{version.label}</strong><small className={styles.savedFilename}>{version.file_path}</small><span>{editionNames[version.edition]} &middot; {mediaBytes(version.file_size)}</span></div>
        {edit?.id === version.id ? <form className={styles.mappingEditor} onSubmit={event => { event.preventDefault(); void run(() => mutate({ action: "edit", mediaType: version.media_type, tvdbId: version.tvdb_id, id: version.id, label: edit.label, edition: edit.edition })); }}>
          <label>Version label<input required maxLength={120} disabled={busy} value={edit.label} onChange={event => setEdit({ ...edit, label: event.target.value })} /></label><label>Edition<select disabled={busy} value={edit.edition} onChange={event => setEdit({ ...edit, edition: event.target.value as Edition })}>{EDITIONS.map(edition => <option key={edition} value={edition}>{editionNames[edition]}</option>)}</select></label>
          <p className={styles.help}>Editing the edition does not change Preferred Edition. The torrent and selected file stay the same.</p><div className={styles.inline}><button disabled={busy}>Save changes</button><button type="button" disabled={busy} onClick={() => setEdit(null)}>Cancel</button></div>
        </form> : <><button type="button" disabled={busy} onClick={() => setEdit({ id: version.id, label: version.label, edition: version.edition })}>Edit</button><button type="button" disabled={busy} onClick={() => void run(() => onManage(version, () => void run(() => load())))}>Manage title</button><button type="button" disabled={busy} onClick={() => remove(version)}>Remove</button></>}
      </li>)}</ul>
      {members.total > 50 && <div className={styles.inline}><button type="button" disabled={busy || page === 0} onClick={() => void run(() => load(page - 1))}>Previous files</button><span>{page * 50 + 1}-{Math.min((page + 1) * 50, members.total)} of {members.total}</span><button type="button" disabled={busy || (page + 1) * 50 >= members.total} onClick={() => void run(() => load(page + 1))}>Next files</button></div>}
    </>}
  </details>;
}
