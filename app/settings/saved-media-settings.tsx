"use client";
import { useEffect, useState, type FormEvent } from "react";
import type { CatalogItem } from "@/modules/tvdb/client";
import { EDITIONS, type Edition, type SavedMediaVersion } from "@/modules/acquisition/saved-media-types";
import { useSettingsPane } from "./settings-workspace";
import styles from "./saved-media.module.css";

const endpoint = "/api/v1/admin/saved-versions";
export const editionNames: Record<Edition, string> = { unknown: "Edition unknown", theatrical: "Standard / theatrical", extended: "Extended", "directors-cut": "Director’s cut", unrated: "Unrated" };
export const mediaBytes = (bytes: number | null) => bytes === null ? "Size unknown" : `${(bytes / 1e9).toFixed(2)} GB`;
type AccountTorrent = { id: number; name: string; size: number | null; ready: boolean; airlocked: boolean };
type Torrent = AccountTorrent & { hash: string; files: Array<{ id: number; name: string; size: number | null; edition: Edition }> };
type Mapping = { season: number; episode: number; name: string; fileId: number | null };
type Release = { hash: string; magnet: string; name: string; size: number | null; edition: Edition; cached: boolean };
async function request<T>(url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}), cache: "no-store", signal });
  const result = await response.json() as { detail?: string };
  if (!response.ok) throw new Error(result.detail || "This operation failed. Try again.");
  return result as T;
}

export function SavedMediaSettings({ mediaType }: { mediaType: "movie" | "series" }) {
  const active = useSettingsPane() === "curated-links";
  const [query, setQuery] = useState(""), [titles, setTitles] = useState<CatalogItem[]>([]), [title, setTitle] = useState<CatalogItem | null>(null);
  const [versions, setVersions] = useState<SavedMediaVersion[]>([]), [defaultEdition, setDefaultEdition] = useState<Edition | null>(null), [truncated, setTruncated] = useState(false);
  const [accountQuery, setAccountQuery] = useState(""), [account, setAccount] = useState<AccountTorrent[]>([]), [accountPage, setAccountPage] = useState(0), [accountTotal, setAccountTotal] = useState(0);
  const [torrent, setTorrent] = useState<Torrent | null>(null), [packTotal, setPackTotal] = useState(0), [usage, setUsage] = useState<{ used: number | null; capacity: number | null } | null>(null);
  const [magnet, setMagnet] = useState(""), [releases, setReleases] = useState<Release[]>([]);
  const [mappingPage, setMappingPage] = useState(0);
  const [fileId, setFileId] = useState<number | null>(null), [mappings, setMappings] = useState<Mapping[]>([]);
  const [edition, setEdition] = useState<Edition>("unknown"), [label, setLabel] = useState(""), [makeDefault, setMakeDefault] = useState(false);
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState(""), [error, setError] = useState(""), [revision, setRevision] = useState(0), [loading, setLoading] = useState(false);
  const target = title ? { mediaType: title.mediaType, tvdbId: title.tvdbId } : null;
  const targetKey = title ? `${title.mediaType}:${title.tvdbId}` : "";
  useEffect(() => {
    if (!active || !targetKey) return;
    const controller = new AbortController();
    const [type, id] = targetKey.split(":");
    void request<{ versions: SavedMediaVersion[]; defaultEdition: Edition | null; truncated: boolean }>(`${endpoint}?mediaType=${type}&tvdbId=${id}`, undefined, controller.signal)
      .then(result => { setVersions(result.versions); setDefaultEdition(result.defaultEdition); setTruncated(result.truncated); })
      .catch(error => { if (!controller.signal.aborted) { setVersions([]); setError(error.message); } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [active, targetKey, revision]);
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setNotice(""); setError("");
    try { await action(); } catch (error) { setError(error instanceof Error ? error.message : "This operation failed."); }
    finally { setBusy(false); }
  }
  function chooseTitle(item: CatalogItem) {
    if ((fileId !== null || mappings.some(mapping => mapping.fileId !== null)) && !window.confirm("Discard the unsaved file mappings and choose another title?")) return;
    setLoading(true); setTitle(item); setTitles([]); setVersions([]); setDefaultEdition(null); setReleases([]); setFileId(null); setMappings([]); setLabel(""); setMakeDefault(false); setNotice(""); setError("");
  }
  async function searchTitles(event: FormEvent) {
    event.preventDefault();
    await run(async () => { const result = await request<{ data: CatalogItem[] }>(`/api/v1/metadata/tvdb/search?query=${encodeURIComponent(query.trim())}&type=${mediaType}`); setTitles(result.data); if (!result.data.length) setNotice("No catalog titles found."); });
  }
  async function inspect(id: number) {
    const result = await request<{ torrent: Torrent; total: number; usage: typeof usage }>(`${endpoint}?mode=files&torrentId=${id}`);
    setTorrent(result.torrent); setPackTotal(result.total); setUsage(result.usage); setFileId(null); setMappings([]);
  }
  async function loadAccount(page = 0) {
    const result = await request<{ downloads: AccountTorrent[]; total: number }>(`${endpoint}?mode=account&q=${encodeURIComponent(accountQuery)}&page=${page}`);
    setAccount(result.downloads); setAccountTotal(result.total); setAccountPage(page);
    if (!result.total) setNotice("No matching torrents in this TorBox account.");
  }
  async function importMagnet(value: string) {
    const result = await request<{ torrentId: number | null; ready: boolean; detail: string }>(endpoint, { action: "import", magnet: value });
    setNotice(result.detail);
    if (result.torrentId) await inspect(result.torrentId);
    await loadAccount();
  }
  async function save(event: FormEvent) {
    event.preventDefault(); if (!target || !torrent) return;
    await run(async () => {
      const selected = mediaType === "movie" ? fileId === null ? [] : [{ fileId }] : mappings.filter(mapping => mapping.fileId !== null).map(({ season, episode, fileId }) => ({ season, episode, fileId }));
      const result = await request<{ count: number }>(endpoint, { ...target, action: "save", torrentId: torrent.id, edition, label, makeDefault, mappings: selected });
      setNotice(`Saved ${result.count} file mapping${result.count === 1 ? "" : "s"}. AirLock protection is unchanged.`); setRevision(value => value + 1); setFileId(null); setMappings([]);
      const resultPack = await request<{ total: number }>(`${endpoint}?mode=files&torrentId=${torrent.id}`); setPackTotal(resultPack.total);
    });
  }
  async function protect() {
    if (!torrent) return;
    const summary = `${torrent.airlocked ? "Release" : "Protect"} the full torrent (${mediaBytes(torrent.size)})? This affects all its files, including ${packTotal} saved mapping(s) in this environment. Other Novi environments and TorBox users of this account may also use it.`;
    if (!window.confirm(summary)) return;
    await run(async () => {
      const result = await request<{ pending: boolean }>(endpoint, { action: "airlock", torrentId: torrent.id, protect: !torrent.airlocked });
      await inspect(torrent.id); await loadAccount(accountPage);
      setNotice(result.pending ? "TorBox accepted the protection change; its status is still pending. Refresh to confirm." : "TorBox confirmed the protection change.");
    });
  }
  return <div className={styles.manager}>
    <form className={styles.inline} onSubmit={searchTitles}><label>Find a {mediaType === "movie" ? "movie" : "TV show"}<input value={query} onChange={event => setQuery(event.target.value)} minLength={2} maxLength={120} required /></label><button disabled={busy}>Search catalog</button></form>
    {titles.length > 0 && <ul className={styles.results}>{titles.map(item => <li key={item.tvdbId}><button type="button" disabled={busy} onClick={() => chooseTitle(item)}>{item.name} · {item.year ?? "Year unknown"}</button></li>)}</ul>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {title && <>
      <div className={styles.heading}><h3>{title.name} <small>{title.year}</small></h3><a href={`/title/${title.mediaType}/${title.tvdbId}`}>Open title</a></div>
      <section aria-label="Saved versions">
        <div className={styles.inline}><label>Normal Watch preference<select disabled={busy || loading} value={defaultEdition ?? "automatic"} onChange={event => void run(async () => {
          await request(endpoint, { ...target, action: "default", edition: event.target.value === "automatic" ? null : event.target.value }); setRevision(value => value + 1);
        })}><option value="automatic">Automatic selection</option>{[...new Set(versions.map(version => version.edition))].map(value => <option key={value} value={value}>{editionNames[value]}</option>)}{defaultEdition && !versions.some(version => version.edition === defaultEdition) && <option value={defaultEdition}>{editionNames[defaultEdition]} (no saved files)</option>}</select></label><button type="button" disabled={busy || loading} onClick={() => setRevision(value => value + 1)}>Refresh versions</button></div>
        <p className={styles.help}>Saved encodings of the preferred edition are tried first. Automatic fallback keeps an explicitly selected alternate cut. AirLock does not change this preference.</p>
        {loading ? <p role="status">Loading saved versions…</p> : versions.length === 0 ? <p>No manual versions saved for this title.</p> : <ul className={styles.results}>{versions.map(version => <li className={styles.savedRow} key={version.id}><div><strong>{version.label}</strong><span>{editionNames[version.edition]} · {mediaBytes(version.file_size)}{mediaType === "series" ? ` · S${version.season} E${version.episode}` : ""}</span><small>{version.file_path}</small></div><button type="button" disabled={busy} onClick={() => void run(() => inspect(version.torrent_id))}>Inspect torrent</button><button type="button" disabled={busy} onClick={() => {
          if (window.confirm("Remove this saved mapping? Its torrent, protection, and other movie/episode mappings stay in place.")) void run(async () => { await request(endpoint, { ...target, action: "remove", id: version.id }); setRevision(value => value + 1); setNotice("Removed this mapping."); });
        }}>Remove</button></li>)}</ul>}
        {truncated && <p>Showing the first 500 mappings. Additional episodes remain saved.</p>}
      </section>
      <section aria-label="Find a source"><h3>Add a version or pack</h3>
        <div className={styles.inline}><label>Edition<select disabled={busy} value={edition} onChange={event => setEdition(event.target.value as Edition)}>{EDITIONS.map(value => <option value={value} key={value}>{editionNames[value]}</option>)}</select></label><button type="button" disabled={busy} onClick={() => void run(async () => {
          const result = await request<{ results: Release[]; failedProviders: number }>(`${endpoint}?mode=search&mediaType=${mediaType}&tvdbId=${title.tvdbId}&edition=${edition}`); setReleases(result.results); setNotice(`${result.results.length} magnet candidates found${result.failedProviders ? `; ${result.failedProviders} provider(s) failed` : ""}. Review the files before saving.`);
        })}>Search releases</button></div>
        {releases.length > 0 && <ul className={styles.results}>{releases.map(release => <li className={styles.savedRow} key={release.hash}><div><strong>{release.name}</strong><span>{mediaBytes(release.size)} · {editionNames[release.edition]} · {release.cached ? "Cached when checked" : "Not cached"}</span></div><button type="button" disabled={busy || !release.cached} onClick={() => void run(() => importMagnet(release.magnet))}>Import cached torrent</button></li>)}</ul>}
        <form className={styles.inline} onSubmit={event => { event.preventDefault(); void run(() => importMagnet(magnet)); }}><label>Paste a magnet<input value={magnet} onChange={event => setMagnet(event.target.value)} maxLength={8192} required placeholder="magnet:?xt=urn:btih:…" /></label><button disabled={busy}>Import cached magnet</button></form>
        <p className={styles.help}>Imports reuse an existing torrent by hash. Uncached downloads can be added in TorBox, then selected below.</p>
        <form className={styles.inline} onSubmit={event => { event.preventDefault(); void run(() => loadAccount()); }}><label>TorBox account filter<input value={accountQuery} onChange={event => setAccountQuery(event.target.value)} maxLength={150} /></label><button disabled={busy}>Refresh account torrents</button></form>
        {account.length > 0 && <ul className={styles.results}>{account.map(item => <li className={styles.savedRow} key={item.id}><div><strong>{item.name}</strong><span>{mediaBytes(item.size)} · {item.ready ? "Ready" : "Preparing"}{item.airlocked ? " · AirLock protected" : ""}</span></div><button type="button" disabled={busy} onClick={() => void run(() => inspect(item.id))}>Inspect files</button></li>)}</ul>}
        {accountTotal > 50 && <div className={styles.inline}><button disabled={busy || accountPage === 0} onClick={() => void run(() => loadAccount(accountPage - 1))}>Previous torrents</button><span>{accountPage * 50 + 1}–{Math.min(accountTotal, accountPage * 50 + 50)} of {accountTotal}</span><button disabled={busy || (accountPage + 1) * 50 >= accountTotal} onClick={() => void run(() => loadAccount(accountPage + 1))}>Next torrents</button></div>}
      </section>
      {torrent && <section aria-label="Map torrent files"><h3>{torrent.name}</h3><p>Full torrent: {mediaBytes(torrent.size)} · {torrent.ready ? "Ready" : "Preparing"} · {packTotal} saved mapping(s)</p>
        <div className={styles.inline}><span>{torrent.airlocked ? "AirLock protected" : "Not AirLock protected"}. Storage: {mediaBytes(usage?.used ?? null)} / {mediaBytes(usage?.capacity ?? null)}</span><button type="button" disabled={busy || !torrent.ready} onClick={() => void protect()}>{torrent.airlocked ? "Release AirLock protection" : "Protect full torrent in AirLock"}</button><button type="button" disabled={busy} onClick={() => void run(() => inspect(torrent.id))}>Refresh torrent status</button></div>
        <p className={styles.help}>Map only files you have reviewed. Edition labels are your assertion; file size and names come from TorBox. Runtime is not yet measured here. Saving another movie from this pack reuses its magnet.</p>
        <form onSubmit={save}><fieldset disabled={busy || !torrent.ready} className={styles.fields}>
          <label>Version label<input value={label} onChange={event => setLabel(event.target.value)} required maxLength={120} placeholder="Extended · 1080p" /></label>
          {mediaType === "movie" ? <label>Movie file<select required value={fileId ?? ""} onChange={event => setFileId(event.target.value === "" ? null : Number(event.target.value))}><option value="">Choose one complete movie file</option>{torrent.files.map(file => <option key={file.id} value={file.id}>{file.name} · {mediaBytes(file.size)}</option>)}</select></label> : <>
            <button type="button" onClick={() => void run(async () => { const result = await request<{ mappings: Mapping[]; totalEpisodes: number }>(`${endpoint}?mode=suggest&mediaType=series&tvdbId=${title.tvdbId}&torrentId=${torrent.id}`); setMappings(result.mappings); setMappingPage(0); setNotice(`Review ${result.mappings.length} episodes${result.totalEpisodes > 500 ? " (first 500; import remaining episodes in a later phase)" : ""}. Ambiguous or missing files are left unselected.`); })}>Match aired episodes for review</button>
            {mappings.length > 0 && <p>{mappings.filter(mapping => mapping.fileId !== null).length} / {mappings.length} episodes selected. Unmapped and future episodes use automatic search.</p>}
            <div className={styles.mappingList}>{mappings.slice(mappingPage * 20, mappingPage * 20 + 20).map((mapping, offset) => <label key={`${mapping.season}:${mapping.episode}`}>S{mapping.season} E{mapping.episode} · {mapping.name}<select value={mapping.fileId ?? ""} onChange={event => setMappings(rows => rows.map((row, i) => i === mappingPage * 20 + offset ? { ...row, fileId: event.target.value === "" ? null : Number(event.target.value) } : row))}><option value="">Leave to automatic selection</option>{torrent.files.map(file => <option key={file.id} value={file.id}>{file.name}</option>)}</select></label>)}</div>{mappings.length > 20 && <div className={styles.inline}><button type="button" disabled={mappingPage === 0} onClick={() => setMappingPage(value => value - 1)}>Previous episodes</button><span>{mappingPage * 20 + 1}?{Math.min(mappings.length, mappingPage * 20 + 20)} of {mappings.length}</span><button type="button" disabled={(mappingPage + 1) * 20 >= mappings.length} onClick={() => setMappingPage(value => value + 1)}>Next episodes</button></div>}
          </>}
          <label className={styles.check}><input type="checkbox" checked={makeDefault} onChange={event => setMakeDefault(event.target.checked)} />Prefer this edition for normal Watch</label>
          <button disabled={mediaType === "movie" ? fileId === null : !mappings.some(mapping => mapping.fileId !== null)}>Save reviewed {mediaType === "movie" ? "version" : "episode mappings"}</button>
        </fieldset></form>
      </section>}
    </>}
  </div>;
}
