"use client";
import { useEffect, useRef, useState } from "react";
import type { LinkProblem } from "@/modules/acquisition/link-problems";
import type { TitleView } from "@/modules/acquisition/link-review";
import type { SavedTitleRow } from "@/modules/acquisition/title-links";
import type { CatalogItem } from "@/modules/tvdb/client";
import { mediaRequest } from "./saved-media-workflow";
import { ChangeList, postTitleLinks, TitleLinksPopup, type OpenTitle } from "./title-links-popup";
import { checkTitles, day, improveTitle, problemText, problemTone, titleLinksEndpoint, type LinkChangeRow, type LinkTarget } from "./title-links-workflow";
import styles from "./title-links.module.css";

interface TitleList { total: number; needsReview: number; unchecked: number; titles: SavedTitleRow[] }
type MediaFilter = "all" | "movie" | "series";
const PAGE = 50;
const message = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Try again.";
const keyOf = (title: { media_type: string; tvdb_id: number }) => `${title.media_type}:${title.tvdb_id}`;

/** Saved versions by title. Loads only while `active`; shared with the Curator. */
export function SavedTitles({ active }: { active: boolean }) {
  const today = new Date().toISOString().slice(0, 10);
  const [query, setQuery] = useState(""), [type, setType] = useState<MediaFilter>("all"), [review, setReview] = useState(true), [page, setPage] = useState(0), [revision, setRevision] = useState(0);
  const [list, setList] = useState<TitleList | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState("");
  const [catalog, setCatalog] = useState<{ query: string; items: CatalogItem[] } | null>(null);
  const [selected, setSelected] = useState<Map<string, SavedTitleRow>>(new Map()), [opened, setOpened] = useState<OpenTitle | null>(null);
  const [job, setJob] = useState<{ text: string } | null>(null), [notice, setNotice] = useState(""), [changes, setChanges] = useState<LinkChangeRow[] | null>(null), [undoing, setUndoing] = useState(false);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController(), search = query.trim();
    const timer = setTimeout(async () => {
      setLoading(true); setError("");
      try {
        const result = await mediaRequest<TitleList>(`${titleLinksEndpoint}?${new URLSearchParams({ q: search, type, review: review && !search ? "1" : "0", page: String(page) })}`, undefined, controller.signal);
        if (page > 0 && !result.titles.length) setPage(0); else setList(result);
      } catch (reason) { if (!controller.signal.aborted) setError(message(reason)); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [active, query, type, review, page, revision]);
  // A search also offers titles that have nothing saved yet.
  useEffect(() => {
    const search = query.trim();
    if (!active || search.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => mediaRequest<{ data: CatalogItem[] }>(`/api/v1/metadata/tvdb/search?query=${encodeURIComponent(search)}&type=${type}`, undefined, controller.signal)
      .then(result => { if (!controller.signal.aborted) setCatalog({ query: search, items: result.data.slice(0, 12) }); }).catch(() => { /* Saved titles still show. */ }), 600);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [active, query, type]);

  const searching = query.trim().length > 0;
  const savedKeys = new Set(list?.titles.map(keyOf));
  const suggestions = catalog?.query === query.trim() ? catalog.items.filter(item => !savedKeys.has(`${item.mediaType}:${item.tvdbId}`)) : [];
  const pages = list ? Math.ceil((review && !searching ? list.needsReview : list.total) / PAGE) : 0;
  const filter = (change: () => void) => { change(); setPage(0); };

  async function work(text: string, action: (signal: AbortSignal) => Promise<string>) {
    if (stop.current) return;
    const controller = stop.current = new AbortController();
    setJob({ text }); setNotice("");
    try { setNotice(await action(controller.signal)); } catch (reason) { setNotice(message(reason)); }
    finally { stop.current = null; setJob(null); setRevision(value => value + 1); }
  }
  const checkAll = () => work("Checking links…", async signal => {
    const { titles } = await mediaRequest<{ titles: LinkTarget[] }>(`${titleLinksEndpoint}?mode=due`);
    const { done, failed } = await checkTitles(titles, postTitleLinks, signal, (count, missed) => setJob({ text: `Checked ${count} of ${titles.length} titles${missed ? `, ${missed} could not be checked` : ""}` }));
    return `${signal.aborted ? "Stopped. Checked" : "Checked"} ${done - failed} of ${titles.length} titles.${failed ? ` ${failed} could not be checked.` : ""}`;
  });
  const improve = () => work("Looking for better links…", async signal => {
    const titles = [...selected.values()], found: LinkChangeRow[] = [];
    setChanges([]);
    for (const [index, title] of titles.entries()) {
      if (signal.aborted) break;
      const name = title.name ?? `TVDB ${title.tvdb_id}`, prefix = `${index + 1} of ${titles.length} · ${name}`;
      setJob({ text: prefix });
      try {
        const view = await postTitleLinks<TitleView>({ action: "check", mediaType: title.media_type, tvdbId: title.tvdb_id });
        const result = await improveTitle(view, postTitleLinks, { today, signal, onProgress: text => setJob({ text: `${prefix} · ${text}` }), onChange: change => { found.push(change); setChanges([...found]); } });
        if (result.busy) return "Stopped early because search sources are busy. Try again later, or use the Curator, which searches from your computer.";
      } catch (reason) { if (titles.length === 1) throw reason; }
    }
    setSelected(new Map());
    return signal.aborted ? "Stopped." : "";
  });
  async function undo(change: LinkChangeRow) {
    setUndoing(true); setNotice("");
    try { await postTitleLinks({ action: "undo", id: change.id }); setChanges(old => old && old.map(item => item.id === change.id ? { ...item, undone: true } : item)); setRevision(value => value + 1); }
    catch (reason) { setNotice(message(reason)); }
    finally { setUndoing(false); }
  }
  const toggle = (title: SavedTitleRow) => setSelected(old => { const next = new Map(old); if (!next.delete(keyOf(title))) next.set(keyOf(title), title); return next; });

  return <div className={styles.page}>
    <div className={`${styles.bar} ${styles.spread}`}><p className={`${styles.muted} ${styles.grow}`}>The links Novi plays, by title. Open one to see and change what each season, episode or version uses.</p><button type="button" disabled={Boolean(job)} onClick={() => void checkAll()}>Check all links</button></div>
    {job && <div role="status" className={styles.notice}><span>{job.text}</span><button type="button" className={styles.plain} onClick={() => stop.current?.abort()}>Stop</button></div>}
    {job && <p className={`${styles.muted} ${styles.gap}`}>Keep this page open until it finishes.</p>}
    {notice && <p role="status" className={styles.notice}>{notice}</p>}
    {changes && !(job && !changes.length) ? <><div className={`${styles.bar} ${styles.spread} ${styles.gap}`}><h3>{changes.length} {changes.length === 1 ? "link" : "links"} changed</h3><button type="button" className={styles.primary} disabled={Boolean(job)} onClick={() => { setChanges(null); setNotice(""); }}>Done</button></div><p className={styles.muted}>Links you chose yourself were left alone.</p><ChangeList changes={changes} busy={undoing || Boolean(job)} showTitle onUndo={change => void undo(change)} /></> : <>
      <div className={`${styles.bar} ${styles.gap}`}><input type="search" className={styles.grow} aria-label="Search movies and shows" placeholder="Search movies and shows" maxLength={120} value={query} onChange={event => filter(() => setQuery(event.target.value))} />
        <div className={styles.choices} role="group" aria-label="Media type">{([["all", "All"], ["movie", "Movies"], ["series", "TV shows"]] as const).map(([id, name]) => <button type="button" key={id} aria-pressed={type === id} onClick={() => filter(() => setType(id))}>{name}</button>)}</div></div>
      {!searching && <div className={`${styles.choices} ${styles.gap}`} role="group" aria-label="Titles to show"><button type="button" aria-pressed={review} onClick={() => filter(() => setReview(true))}>Needs review{list ? ` (${list.needsReview})` : ""}</button><button type="button" aria-pressed={!review} onClick={() => filter(() => setReview(false))}>All titles{list ? ` (${list.total})` : ""}</button></div>}
      {list && list.unchecked > 0 && !job && !searching && <p className={`${styles.muted} ${styles.gap}`}>{list.unchecked} {list.unchecked === 1 ? "title has" : "titles have"} not been checked yet. Novi checks some every night, or use <strong>Check all links</strong>.</p>}
      {error && <p role="alert" className={`${styles.notice} ${styles.error}`}><span>{error}</span><button type="button" className={styles.plain} onClick={() => setRevision(value => value + 1)}>Retry</button></p>}
      <div aria-busy={loading}>
        {loading && !list && <p role="status" className={styles.gap}>Loading saved links&hellip;</p>}
        {list && !list.titles.length && !error && <p className={styles.gap}>{searching ? "No saved titles match." : review ? "Nothing needs review." : "Nothing is saved yet."}</p>}
        <ul className={styles.list}>{list?.titles.map(title => <TitleRow key={keyOf(title)} title={title} selected={selected.has(keyOf(title))} disabled={Boolean(job)} onToggle={() => toggle(title)} onOpen={() => setOpened({ mediaType: title.media_type, tvdbId: title.tvdb_id, name: title.name ?? `TVDB ${title.tvdb_id}`, year: title.year })} />)}</ul>
      </div>
      <div className={styles.footer}><button type="button" disabled={!selected.size || Boolean(job)} onClick={() => void improve()}>Find better links for selected{selected.size ? ` (${selected.size})` : ""}</button>
        {pages > 1 && <><span className={`${styles.muted} ${styles.grow}`}>Page {page + 1} of {pages}</span><button type="button" disabled={page === 0 || loading} onClick={() => setPage(page - 1)}>Previous</button><button type="button" disabled={page + 1 >= pages || loading} onClick={() => setPage(page + 1)}>Next</button></>}</div>
      {searching && suggestions.length > 0 && <><h3 className={styles.gap}>Nothing saved yet</h3><ul className={styles.list}>{suggestions.map(item => <li key={`${item.mediaType}:${item.tvdbId}`}><button type="button" className={styles.rowButton} disabled={Boolean(job)} onClick={() => setOpened(item)}><span className={styles.rowMain}><strong>{item.name}</strong><span className={styles.muted}>{[item.year, item.mediaType === "movie" ? "Movie" : "TV show"].filter(Boolean).join(" · ")}</span></span></button></li>)}</ul></>}
    </>}
    {opened && <TitleLinksPopup key={`${opened.mediaType}:${opened.tvdbId}`} title={opened} today={today} onClose={changed => { setOpened(null); if (changed) setRevision(value => value + 1); }} />}
  </div>;
}

function TitleRow({ title, selected, disabled, onToggle, onOpen }: { title: SavedTitleRow; selected: boolean; disabled: boolean; onToggle: () => void; onOpen: () => void }) {
  const name = title.name ?? `TVDB ${title.tvdb_id}`, movie = title.media_type === "movie", problems = Object.entries(title.review) as Array<[LinkProblem, number]>;
  return <li><input type="checkbox" aria-label={`Select ${name}`} disabled={disabled} checked={selected} onChange={onToggle} />
    <button type="button" className={styles.rowButton} disabled={disabled} onClick={onOpen}>
      <span className={styles.rowMain}><strong className={styles.name}>{name}{title.year ? <span className={styles.muted}> {title.year}</span> : null}</strong><span className={styles.muted}>{movie ? `Movie · ${title.links} ${title.links === 1 ? "version" : "versions"}` : `TV show · ${title.aired ? `${title.linked} of ${title.aired} episodes` : `${title.linked} episodes`} · ${title.links} ${title.links === 1 ? "link" : "links"}`}</span></span>
      <span className={styles.rowSide}>{problems.length ? problems.sort((a, b) => b[1] - a[1]).map(([problem, count]) => <span key={problem} className={styles[problemTone(problem)]}>{problemText(problem)}{movie ? "" : ` · ${count}`}</span>) : title.checked_at ? <span className={styles.ok} title={`Checked ${day(title.checked_at.slice(0, 10))}`}>OK</span> : <span className={styles.muted}>Not checked yet</span>}</span>
    </button></li>;
}
