"use client";

import { useEffect, useState } from "react";
import { SavedMediaSettings } from "./saved-media-settings";
import { AllSavedMediaSettings } from "./all-saved-media";
import savedStyles from "./saved-media.module.css";
import { useSettingsPane } from "./settings-workspace";
import settings from "./settings.module.css";
import styles from "./curated-links.module.css";

interface Member { type: "movie" | "series"; id: number; scope: number; episodes: number; preset: string }
interface LinkGroup { hash: string; title: string; size: number | null; saved: string; members: Member[] }
interface LinkList { groups: LinkGroup[]; total: number }
interface LinkMutation { count: number; grouped?: boolean }
interface MemberDetail { name: string; files: Array<{ name: string; size: number | null }> }
const endpoint = "/api/v1/admin/curated-links";
const presetNames: Record<string, string> = { compact: "Compact", balanced: "Standard", cinema: "Cinema" };
const formatSize = (size: number | null) => {
  if (size == null) return "Size unavailable";
  if (size >= 1e12) return `${(size / 1e12).toFixed(2)} TB`;
  return size >= 1e9 ? `${(size / 1e9).toFixed(2)} GB` : `${Math.round(size / 1e6)} MB`;
};

export function CuratedLinksSettings() {
  const [tab, setTab] = useState<"movie" | "series" | "manual" | "automatic">("movie");
  return <section className={settings.section}>
    <div className={settings.heading}><h2>Saved versions</h2><span>Choose exact movie and episode files, set a preferred edition, and protect shared torrents independently.</span></div>
    <div className={savedStyles.tabs} role="group" aria-label="Saved version sections">{([["movie", "Movies"], ["series", "TV shows"], ["manual", "All manually saved"], ["automatic", "Automatic picks"]] as const).map(([id, name]) => <button type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{name}</button>)}</div>
    <div hidden={tab !== "movie"}><SavedMediaSettings mediaType="movie" /></div>
    <div hidden={tab !== "series"}><SavedMediaSettings mediaType="series" /></div>
    <div hidden={tab !== "manual"}><AllSavedMediaSettings active={tab === "manual"} /></div>
    <div hidden={tab !== "automatic"}><AutomaticCuratedLinksSettings /></div>
  </section>;
}

function AutomaticCuratedLinksSettings() {
  const pane = useSettingsPane();
  const [query, setQuery] = useState("");
  const [type, setType] = useState("all");
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(0);
  const [preset, setPreset] = useState("");
  const [list, setList] = useState<LinkList>();
  const [loading, setLoading] = useState(false);
  const [version, setVersion] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<{ hash: string; action: "refresh" | "delete" }>();

  useEffect(() => {
    if (pane !== "curated-links") return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      setLoadError("");
      try {
        const params = new URLSearchParams({ q: query, type, sort, page: String(page) });
        const response = await fetch(endpoint + "?" + params, { signal: controller.signal });
        const result = await response.json() as LinkList & { detail?: string };
        if (!response.ok) throw new Error(result.detail);
        if (page > 0 && result.total <= page * 25) setPage(Math.max(0, Math.ceil(result.total / 25) - 1));
        else setList(result);
      } catch (error) {
        if (!controller.signal.aborted) setLoadError(error instanceof Error ? error.message : "Saved links could not be loaded.");
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [pane, query, type, sort, page, version]);

  async function refresh(group: LinkGroup) {
    setBusy({ hash: group.hash, action: "refresh" });
    setNotice("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ hash: group.hash, preset: preset || null }) });
      const result = await response.json() as LinkMutation & { detail?: string };
      if (!response.ok) throw new Error(result.detail);
      setNotice(result.grouped ? "Saved a replacement link for the full movie group."
        : result.count === 1 ? "Saved a replacement link." : `Updated ${result.count} saved selections.`);
      setVersion(value => value + 1);
    } catch (error) { setNotice(error instanceof Error ? error.message : "The replacement search failed."); }
    finally { setBusy(undefined); }
  }

  async function remove(group: LinkGroup) {
    const count = group.members.length;
    const coverage = count === 1 ? "one saved selection" : `${count} saved selections`;
    if (!window.confirm(`Delete “${group.title}” from Saved links? This removes ${coverage}.`)) return;
    setBusy({ hash: group.hash, action: "delete" });
    setNotice("");
    try {
      const params = new URLSearchParams({ group: group.hash, count: String(count) });
      const response = await fetch(endpoint + "?" + params, { method: "DELETE" });
      const result = await response.json() as LinkMutation & { detail?: string };
      if (!response.ok) throw new Error(result.detail);
      setNotice(`Deleted the link and ${result.count === 1 ? "its saved selection" : `all ${result.count} saved selections`}.`);
      setList(previous => previous && { total: previous.total - 1, groups: previous.groups.filter(item => item.hash !== group.hash) });
      setVersion(value => value + 1);
    } catch (error) { setNotice(error instanceof Error ? error.message : "The saved link could not be deleted."); }
    finally { setBusy(undefined); }
  }

  return <section className={settings.section}>
    <div className={settings.heading}><h3>Automatic picks</h3><span>Browse the releases Novi has saved for playback. Fetch a replacement when a release is unsuitable.</span></div>
    <div className={styles.filters}>
      <label>Search<input type="search" maxLength={150} placeholder="Release title or TVDB ID" value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} /></label>
      <label>Media<select value={type} onChange={event => { setType(event.target.value); setPage(0); }}><option value="all">All media</option><option value="movie">Movies</option><option value="series">TV shows</option></select></label>
      <label>Sort by<select value={sort} onChange={event => { setSort(event.target.value); setPage(0); }}><option value="newest">Newest saved</option><option value="oldest">Oldest saved</option><option value="size-desc">Largest first</option><option value="size-asc">Smallest first</option><option value="title">Release title</option></select></label>
      <label>Replacement size<select value={preset} onChange={event => setPreset(event.target.value)} disabled={Boolean(busy)}><option value="">Use saved preset</option>{Object.entries(presetNames).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label>
    </div>
    {notice && <p role="status">{notice}</p>}
    {loadError && <p role="alert">{loadError} <button type="button" onClick={() => setVersion(value => value + 1)}>Retry</button></p>}
    <div className={styles.list} aria-busy={loading}>
      {loading && <p role="status">Loading saved links…</p>}
      {!loading && !loadError && list?.total === 0 && <p>{query || type !== "all" ? "No links match these filters." : "No saved links yet. Publish a local scan to populate this list."}</p>}
      {list?.groups.map(group => <LinkRow key={group.hash} group={group} disabled={Boolean(busy)}
        action={busy?.hash === group.hash ? busy.action : undefined}
        refresh={() => void refresh(group)} remove={() => void remove(group)} />)}
    </div>
    {list && list.total > 0 && <nav className={styles.pages} aria-label="Saved link pages">
      <span>{page * 25 + 1}–{Math.min((page + 1) * 25, list.total)} of {list.total} links</span>
      <button type="button" disabled={page === 0 || loading} onClick={() => setPage(value => value - 1)}>Previous</button>
      <button type="button" disabled={(page + 1) * 25 >= list.total || loading} onClick={() => setPage(value => value + 1)}>Next</button>
    </nav>}
  </section>;
}

function LinkRow({ group, disabled, action, refresh, remove }: {
  group: LinkGroup; disabled: boolean; action?: "refresh" | "delete"; refresh: () => void; remove: () => void;
}) {
  const [details, setDetails] = useState<Record<string, MemberDetail>>();
  const [fileTotal, setFileTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [detailError, setDetailError] = useState(false);
  const movies = group.members.filter(member => member.type === "movie").length;
  const episodes = group.members.reduce((count, member) => count + member.episodes, 0);
  const presets = [...new Set(group.members.map(member => presetNames[member.preset] ?? member.preset))];
  async function loadDetails() {
    if ((details && !detailError) || loading) return;
    setLoading(true);
    setDetailError(false);
    try {
      let offset: number | null = 0;
      while (offset !== null && offset < group.members.length) {
        const params = new URLSearchParams({ group: group.hash, offset: String(offset) });
        const response = await fetch(endpoint + "?" + params);
        if (!response.ok) throw new Error();
        const page: { details: Record<string, MemberDetail>; fileTotal: number | null; nextOffset: number | null } = await response.json();
        setDetails(previous => ({ ...previous, ...page.details }));
        if (page.fileTotal != null) setFileTotal(page.fileTotal);
        offset = page.nextOffset;
      }
    } catch { setDetailError(true); }
    finally { setLoading(false); }
  }
  return <article className={styles.row}>
    <div className={styles.summary}>
      <div><h3>{group.title}</h3><p>{[movies ? `${movies} ${movies === 1 ? "movie" : "movies"}` : "", episodes ? `${episodes} ${episodes === 1 ? "episode" : "episodes"}` : "", ...presets].filter(Boolean).join(" · ")}</p></div>
      <div className={styles.metrics}><span>{formatSize(fileTotal ?? group.size)}
        {fileTotal != null ? " · TorBox file total" : group.size != null ? " · reported" : ""}</span><time dateTime={group.saved}>{group.saved}</time></div>
      <div className={styles.actions}>
        <button type="button" disabled={disabled} onClick={refresh}>{action === "refresh" ? "Searching…" : "Fetch new link"}</button>
        <button type="button" className={styles.deleteButton} disabled={disabled} onClick={remove}
          aria-label={action === "delete" ? "Deleting saved link" : `Delete saved link for ${group.title}`} title="Delete saved link">
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 6h18M8 6V4h8v2M5 6l1 14h12l1-14M10 10v6m4-6v6" />
          </svg>
        </button>
      </div>
    </div>
    <details onToggle={event => { if (event.currentTarget.open) void loadDetails(); }}>
      <summary>{group.members.length === 1 ? "View saved coverage" : `View ${group.members.length} grouped selections`}</summary>
      {loading && <p role="status">Loading file details…</p>}
      {detailError && <p role="alert">Some file details could not be loaded. <button type="button" onClick={() => void loadDetails()}>Retry</button></p>}
      {fileTotal != null && group.size != null && fileTotal !== group.size &&
        <p>Saved size estimate: {formatSize(group.size)}. Size sorting uses this estimate.</p>}
      <ul className={styles.members}>{group.members.map(member => {
        const detail = details?.[`${member.type}:${member.id}`];
        const files = detail?.files ?? [];
        return <li key={`${member.type}:${member.id}:${member.scope}`}>
        {detail?.name ?? `${member.type === "movie" ? "Movie" : "Show"} · TVDB ${member.id}`}
        {member.type === "series" && ` · ${member.scope === 0 ? "Show pack" : member.scope % 10000 === 0
          ? `Season ${member.scope / 10000}` : `Season ${Math.floor(member.scope / 10000)}, episode ${member.scope % 10000}`}`}
        {member.type === "movie" && (files.length > 1 ? <ul>{files.map((file, index) =>
          <li key={`${file.name}:${index}`}>{file.name} <span className={styles.fileSize}>{formatSize(file.size)}</span></li>)}</ul>
          : (detail || !loading) && <span className={styles.fileSize}>{formatSize(files[0]?.size ?? null)}</span>)}
      </li>;
      })}</ul>
    </details>
  </article>;
}
