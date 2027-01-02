"use client";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { AudioResult, FindResult } from "@/modules/acquisition/link-actions";
import type { LinkProblem } from "@/modules/acquisition/link-problems";
import type { TitleView } from "@/modules/acquisition/link-review";
import { EDITIONS, type Edition } from "@/modules/acquisition/saved-media-types";
import { useModalDialog } from "../use-modal-dialog";
import { ReleasePicker } from "./release-picker";
import { audioText, busyAdvice, bytes, day, editionNames, episodesOf, episodeState, improveTitle, keepable, linkDetails, linkKind, mediaRequest, problemText, problemTone, reportReasons, resolutionName, reviewCount, savedVersionsEndpoint, seasonGroups, seasonsName, summarise, summaryText,
  targetName, titleLinksEndpoint, type Episode, type LinkChangeRow, type LinkTarget, type Post, type SavedLink } from "./title-links-workflow";
import styles from "./title-links.module.css";

export interface OpenTitle { mediaType: "movie" | "series"; tvdbId: number; name: string; year: string | null }
type Pane = { name: "overview" } | { name: "item"; target: LinkTarget } | { name: "pick"; target: LinkTarget } | { name: "blocked" } | { name: "changes" };
interface Notice { text: string; undo?: string; error?: boolean }
const message = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Try again.";
const wait = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds));
export const postTitleLinks: Post = body => mediaRequest(titleLinksEndpoint, body);

/** A list of changes, each with its own Undo. Shared with the page's bulk job. */
export function ChangeList({ changes, busy, showTitle, onUndo }: { changes: readonly LinkChangeRow[]; busy: boolean; showTitle: boolean; onUndo: (change: LinkChangeRow) => void }) {
  if (!changes.length) return <p className={styles.gap}>No better links were found. Nothing changed.</p>;
  return <ul className={styles.list}>{changes.map(change => <li key={change.id}><div className={styles.plainRow}>
    <div className={styles.grow}><strong>{showTitle && change.where !== change.title ? `${change.title} · ${change.where}` : change.where}</strong><p className={`${styles.muted} ${styles.name}`}>{change.from}</p><p className={styles.name}>&rarr; {change.to}</p></div>
    {change.undone ? <span className={styles.muted}>Undone</span> : <button type="button" disabled={busy} aria-label={`Undo ${change.where}`} onClick={() => onUndo(change)}>Undo</button>}
  </div></li>)}</ul>;
}

/** Everything saved for one title: what each season, episode or version uses, and how to change it. */
export function TitleLinksPopup({ title, today, local, onClose }: { title: OpenTitle; today: string; local: boolean; onClose: (changed: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null), paneElement = useRef<HTMLDivElement>(null), headingId = useId();
  const [view, setView] = useState<TitleView | null>(null), [pane, setPane] = useState<Pane>({ name: "overview" });
  const [working, setWorking] = useState(""), [checking, setChecking] = useState(false), [notice, setNotice] = useState<Notice | null>(null), [reporting, setReporting] = useState(false), [stoppable, setStoppable] = useState(false);
  const [changes, setChanges] = useState<LinkChangeRow[]>([]);
  const lock = useRef(false), changed = useRef(false), live = useRef(true), checked = useRef(new Set<string>()), stop = useRef<AbortController | null>(null), outside = useRef(false);
  const movie = title.mediaType === "movie";
  const { mediaType, tvdbId } = title;
  useModalDialog(dialog, true);
  useEffect(() => { live.current = true; return () => { live.current = false; stop.current?.abort(); }; }, []);

  /** Checks the links of some seasons again, or of the movie. The stored result shows until it is done. */
  const check = useCallback(async (seasons?: number[]) => {
    const key = seasons?.join(",") ?? "all";
    checked.current.add(key); setChecking(true);
    try { const next = await postTitleLinks<TitleView>({ action: "check", mediaType, tvdbId, ...(seasons ? { seasons } : {}) }); if (live.current) setView(next); return next; }
    catch (reason) { checked.current.delete(key); throw reason; }
    finally { if (live.current) setChecking(false); }
  }, [mediaType, tvdbId]);
  useEffect(() => {
    const controller = new AbortController();
    mediaRequest<TitleView>(`${titleLinksEndpoint}?mode=title&mediaType=${mediaType}&tvdbId=${tvdbId}`, undefined, controller.signal)
      .then(async next => { if (controller.signal.aborted) return; setView(next); if (mediaType === "movie") await check(); })
      .catch(reason => { if (!controller.signal.aborted) setNotice({ text: message(reason), error: true }); });
    return () => controller.abort();
  }, [mediaType, tvdbId, check]);
  const paneKey = `${pane.name}:${"target" in pane ? JSON.stringify(pane.target) : ""}`;
  useEffect(() => { paneElement.current?.scrollTo({ top: 0 }); paneElement.current?.focus({ preventScroll: true }); }, [paneKey]);

  // Opening a season checks its links again, once per visit.
  const openSeasons = pane.name === "item" ? pane.target.seasons?.join(",") ?? "" : "";
  useEffect(() => {
    if (!openSeasons || checked.current.has(openSeasons)) return;
    const timer = setTimeout(() => void check(openSeasons.split(",").map(Number)).catch(() => { /* The stored check still shows. */ }), 0);
    return () => clearTimeout(timer);
  }, [openSeasons, check]);

  function open(next: Pane) {
    setPane(next); setReporting(false); setNotice(null);
  }
  async function run(text: string, action: () => Promise<Notice | null>) {
    if (lock.current) return;
    lock.current = true; setWorking(text); setNotice(null);
    try { const next = await action(); if (live.current) setNotice(next); }
    catch (reason) { if (live.current) setNotice({ text: message(reason), error: true }); }
    finally { lock.current = false; if (live.current) { setWorking(""); setReporting(false); } }
  }
  const body = (target: LinkTarget) => ({ mediaType, tvdbId, ...(target.seasons ? { seasons: target.seasons } : {}), ...(target.episode != null ? { episode: target.episode } : {}), ...(target.version ? { version: target.version } : {}) });
  async function refresh(target: LinkTarget) { changed.current = true; await check(movie ? undefined : target.seasons); }

  const find = (target: LinkTarget) => run(`Searching for ${targetName(target)}…`, async () => {
    const wide = (target.seasons?.length ?? 0) > 1;
    const result = await postTitleLinks<FindResult>({ action: "find", ...body(target), ...(wide ? { wide } : {}) });
    if (result.status !== "saved") return { text: result.status === "busy" ? `Most search sources did not answer. ${busyAdvice(local)}` : result.status === "none" ? "No cached release was found." : "Nothing better was found. The current link stays." };
    await refresh(target);
    // A movie version may have been replaced by the automatic one.
    if (movie) setPane({ name: "overview" });
    return { text: `New link saved: ${result.release}`, undo: result.changeId ?? undefined };
  });
  const report = (target: LinkTarget, reason: string) => run("Blocking this copy and looking for another…", async () => {
    const result = await postTitleLinks<FindResult>({ action: "report", ...body(target), reason });
    await refresh(target);
    if (movie) setPane({ name: "overview" });
    return { text: result.status === "saved" ? `Blocked that copy. New link saved: ${result.release}` : "Blocked that copy. Nothing else was found, so Novi searches at the next play.", undo: result.changeId ?? undefined };
  });
  const change = (text: string, done: string, target: LinkTarget, action: object) => run(text, async () => {
    const result = await postTitleLinks<{ changeId?: string | null }>({ ...body(target), ...action });
    await refresh(target);
    if (movie) setPane({ name: "overview" });
    return { text: done, undo: result.changeId ?? undefined };
  });
  const undo = (id: string) => run("Undoing…", async () => {
    const { keys } = await postTitleLinks<{ keys: number[] }>({ action: "undo", id });
    changed.current = true; setChanges(old => old.map(item => item.id === id ? { ...item, undone: true } : item));
    await check(movie ? undefined : [...new Set(keys.map(key => Math.floor(key / 10000)))]);
    return { text: "Change undone." };
  });
  const checkAudio = (target: LinkTarget) => run("Checking audio in TorBox…", async () => {
    for (let attempt = 0; attempt < 6 && live.current; attempt++) {
      const result = await postTitleLinks<AudioResult>({ action: "audio", ...body(target) });
      if (result.status === "checked") { await refresh(target); return { text: result.audio.english === false ? "This copy has no English audio. Find a better link or report it." : result.audio.english ? "English audio found." : "The file does not name its languages." }; }
      await wait(3000);
    }
    return { text: "TorBox is still preparing this release. Try again in a minute." };
  });
  const keep = (target: LinkTarget, link: SavedLink, problem: LinkProblem, value: boolean) => run("Saving…", async () => {
    await postTitleLinks({ action: "keep", ...body(target), hash: link.hash, problem, keep: value });
    await refresh(target);
    return { text: value ? "Kept. It only comes back to Needs review if something else goes wrong." : "The warning shows again." };
  });
  const makeDefault = (link: SavedLink) => run("Saving…", async () => {
    await mediaRequest(savedVersionsEndpoint, { action: "default", mediaType, tvdbId, versionId: link.id });
    await refresh({ mediaType, tvdbId });
    return { text: "This version now plays by default." };
  });
  const setEdition = (link: SavedLink, edition: Edition) => run("Saving\u2026", async () => {
    await postTitleLinks({ action: "edition", mediaType, tvdbId, version: link.id, edition });
    await refresh({ mediaType, tvdbId });
    return { text: `Saved as ${editionNames[edition]}.` };
  });
  const fixAll = () => run("Looking for better links…", async () => {
    if (!view) return null;
    const controller = stop.current = new AbortController();
    setChanges([]); setStoppable(true);
    try {
      const result = await improveTitle(view, postTitleLinks, { today, signal: controller.signal, onProgress: text => { if (live.current) setWorking(`${text}…`); },
        onChange: item => { changed.current = true; if (live.current) setChanges(old => [...old, item]); } });
      if (live.current) { setView(result.view); setPane({ name: "changes" }); }
      return result.busy ? { text: `Stopped early because search sources are busy. ${busyAdvice(local)}` } : controller.signal.aborted ? { text: "Stopped." } : null;
    } finally { stop.current = null; if (live.current) setStoppable(false); }
  });
  function close() { stop.current?.abort(); dialog.current?.close(); }
  const isOutside = (event: { target: EventTarget | null; currentTarget: HTMLDialogElement }) => event.target === event.currentTarget;

  const count = view ? reviewCount(view, today) : 0, seasons = view?.seasons.map(season => season.season) ?? [];
  const navigation: Array<{ key: string; label: string; pane: Pane; dot?: string }> = [
    { key: "overview", label: movie ? "Saved versions" : "Overview", pane: { name: "overview" } },
    ...(movie ? [{ key: "add", label: "Add version", pane: { name: "pick", target: { mediaType, tvdbId } } as Pane }] : seasons.map(season => {
      const { tone, missing, flagged } = summarise(view!, [season], today);
      return { key: String(season), label: `Season ${season}`, pane: { name: "item", target: { mediaType, tvdbId, seasons: [season] } } as Pane, dot: missing || flagged ? tone : undefined };
    })),
    ...(view?.blocked.length ? [{ key: "blocked", label: `Blocked (${view.blocked.length})`, pane: { name: "blocked" } as Pane }] : []),
  ];
  const currentKey = pane.name === "item" || pane.name === "pick" ? movie ? pane.name === "pick" && !pane.target.version ? "add" : "overview" : pane.target.seasons?.length === 1 ? String(pane.target.seasons[0]) : "overview" : pane.name === "blocked" ? "blocked" : "overview";

  const shared = { view: view!, today, disabled: Boolean(working), reporting, setReporting, open, find, report, change, checkAudio, keep, makeDefault, setEdition };
  return <dialog ref={dialog} className={styles.popup} aria-labelledby={headingId} onClose={() => onClose(changed.current)}
    onPointerDown={event => { outside.current = isOutside(event); }} onPointerUp={event => { if (outside.current && isOutside(event) && !working) close(); outside.current = false; }}>
    <header className={styles.popupHeader}><div className={styles.identity}>{view?.imageUrl && <img src={view.imageUrl} alt="" />}<div><h2 id={headingId}>{title.name}</h2>
      <p className={styles.muted}>{[title.year, movie ? "Movie" : "TV show", view ? count ? `${count} ${movie ? count === 1 ? "version needs" : "versions need" : count === 1 ? "episode needs" : "episodes need"} review` : "Nothing needs review" : "Loading…"].filter(Boolean).join(" · ")}</p></div></div>
      <button type="button" className={styles.close} aria-label="Close" onClick={close}><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" fill="none" stroke="currentColor" strokeWidth="2" /></svg></button></header>
    <div className={styles.popupBody}>
      <nav className={styles.sidebar} aria-label={`${title.name} sections`}>{view && navigation.map(item => <button type="button" key={item.key} disabled={Boolean(working)} aria-current={currentKey === item.key ? "page" : undefined} onClick={() => open(item.pane)}>{item.label}{item.dot && <i className={`${styles.dot} ${styles[item.dot]}`} role="img" aria-label="Needs review" />}</button>)}</nav>
      <div ref={paneElement} tabIndex={-1} className={styles.pane}>
        {notice && pane.name !== "pick" && <div role={notice.error ? "alert" : "status"} className={`${styles.notice} ${notice.error ? styles.error : ""}`}><span>{notice.text}</span>{notice.undo && <button type="button" className={styles.plain} onClick={() => void undo(notice.undo!)}>Undo</button>}</div>}
        {working && <div role="status" className={styles.notice}><span>{working}</span>{stoppable && <button type="button" className={styles.plain} onClick={() => stop.current?.abort()}>Stop</button>}</div>}
        {!view && !notice && <p role="status">Loading saved links&hellip;</p>}
        {view && pane.name === "overview" && (movie ? <MovieOverview {...shared} /> : <ShowOverview {...shared} count={count} onFix={() => void fixAll()} />)}
        {view && pane.name === "item" && <ItemPane key={paneKey} {...shared} target={pane.target} checking={checking} />}
        {view && pane.name === "pick" && <ReleasePicker key={paneKey} view={view} target={pane.target} today={today} post={postTitleLinks} backLabel={movie && !pane.target.version ? "Saved versions" : pane.target.seasons ? targetName(pane.target) : "Back"}
          onBack={() => open(movie && !pane.target.version || !movie && !pane.target.seasons ? { name: "overview" } : { name: "item", target: pane.target })}
          onSaved={result => void run("Saving…", async () => {
            const saved = [...new Set(result.keys.map(key => Math.floor(key / 10000)))];
            changed.current = true; await check(movie ? undefined : saved);
            setPane(movie || saved.length !== 1 || !pane.target.seasons ? { name: "overview" } : { name: "item", target: pane.target });
            return { text: "Link saved. Novi will keep your choice.", undo: result.changeId ?? undefined };
          })} />}
        {view && pane.name === "blocked" && <><h3>Blocked copies</h3><p className={styles.muted}>Novi and the Curator never pick these. Unblocking one lets them use it again.</p>
          {!view.blocked.length && <p className={styles.gap}>Nothing is blocked.</p>}
          <ul className={styles.list}>{view.blocked.map(item => <li key={item.hash}><div className={styles.plainRow}><div className={styles.grow}><strong className={styles.name}>{item.release ?? `Release ${item.hash.slice(0, 12)}`}</strong><p className={styles.muted}>{[movie ? "" : item.keys.length === 1 ? `Season ${Math.floor(item.keys[0] / 10000)}, episode ${item.keys[0] % 10000}` : seasonsName([...new Set(item.keys.map(key => Math.floor(key / 10000)))]), item.reason ?? "Replaced earlier", item.blockedAt ? day(item.blockedAt.slice(0, 10)) : ""].filter(Boolean).join(" · ")}</p></div>
            <button type="button" disabled={Boolean(working)} onClick={() => void run("Unblocking…", async () => {
              const result = await postTitleLinks<{ changeId: string | null }>({ action: "unblock", mediaType, tvdbId, hash: item.hash });
              changed.current = true; setView(await mediaRequest<TitleView>(`${titleLinksEndpoint}?mode=title&mediaType=${mediaType}&tvdbId=${tvdbId}`));
              return { text: "Unblocked.", undo: result.changeId ?? undefined };
            })}>Unblock</button></div></li>)}</ul></>}
        {view && pane.name === "changes" && <><div className={`${styles.bar} ${styles.spread}`}><h3>{changes.length} {changes.length === 1 ? "link" : "links"} changed</h3><button type="button" className={styles.primary} disabled={Boolean(working)} onClick={() => open({ name: "overview" })}>Done</button></div><p className={styles.muted}>Links you chose yourself were left alone.</p>
          <ChangeList changes={changes} busy={Boolean(working)} showTitle={false} onUndo={item => void undo(item.id)} /></>}
      </div>
    </div>
  </dialog>;
}

interface Shared {
  view: TitleView; today: string; disabled: boolean; reporting: boolean; setReporting: (value: boolean) => void; open: (pane: Pane) => void; find: (target: LinkTarget) => Promise<void>; report: (target: LinkTarget, reason: string) => Promise<void>;
  change: (text: string, done: string, target: LinkTarget, action: object) => Promise<void>; checkAudio: (target: LinkTarget) => Promise<void>; keep: (target: LinkTarget, link: SavedLink, problem: LinkProblem, value: boolean) => Promise<void>; makeDefault: (link: SavedLink) => Promise<void>;
  setEdition: (link: SavedLink, edition: Edition) => Promise<void>;
}
const Row = ({ title, details, release, side, tone, disabled, onOpen }: { title: ReactNode; details: ReactNode; release?: string; side: string; tone: string; disabled: boolean; onOpen: () => void }) =>
  <li><button type="button" className={styles.rowButton} disabled={disabled} onClick={onOpen}><span className={styles.rowMain}><strong>{title}</strong><span className={styles.muted}>{details}</span>{release && <span className={`${styles.muted} ${styles.name}`}>{release}</span>}</span><span className={`${styles.rowSide} ${styles[tone]}`}>{side}</span></button></li>;
const chosen = (link: SavedLink) => link.source === "manual" ? " · Chosen by you" : "";

function ShowOverview({ view, today, disabled, open, count, onFix }: Shared & { count: number; onFix: () => void }) {
  const base = { mediaType: view.mediaType, tvdbId: view.tvdbId };
  return <><div className={`${styles.bar} ${styles.spread}`}><h3>Overview</h3><div className={styles.bar}><button type="button" disabled={disabled} onClick={() => open({ name: "pick", target: base })}>Add a whole-show pack</button>{count > 0 && <button type="button" className={styles.primary} disabled={disabled} onClick={onFix}>Fix all problems</button>}</div></div>
    <p className={styles.muted}>{view.checkedAt ? `Checked ${day(view.checkedAt.slice(0, 10))}. ` : "Not fully checked yet. "}Opening a season checks its links again.</p>
    <ul className={styles.list}>{seasonGroups(view, today).map(group => {
      const summary = summarise(view, group.seasons, today);
      return <Row key={group.seasons.join(",")} disabled={disabled} title={seasonsName(group.seasons)} side={summaryText(summary)} tone={summary.tone} onOpen={() => open({ name: "item", target: { ...base, seasons: group.seasons } })}
        details={group.link ? `${linkDetails(view, group.link)}${chosen(view.links[group.link])}` : summary.links.length === 1 ? `${summary.linked} of ${summary.aired} episodes · ${linkDetails(view, summary.links[0])}` : summary.links.length ? `${summary.links.length} separate links` : "Nothing saved yet"}
        release={group.link ? view.links[group.link].release : undefined} />;
    })}</ul></>;
}

const versionOf = (name: string, link: SavedLink) => link.source === "automatic" ? "automatic" : name;
function MovieOverview({ view, disabled, open }: Shared) {
  const base = { mediaType: view.mediaType, tvdbId: view.tvdbId }, versions = Object.entries(view.links);
  return <><div className={`${styles.bar} ${styles.spread}`}><h3>Saved versions</h3><button type="button" className={styles.primary} disabled={disabled} onClick={() => open({ name: "pick", target: base })}>Add version</button></div>
    {!versions.length && <p className={styles.gap}>Nothing is saved. Novi searches when you press Play.</p>}
    <ul className={styles.list}>{versions.map(([name, link]) => {
      const plays = view.movie?.plays === name, problem = plays ? view.movie!.problem : null, kept = problem && link.kept.includes(problem);
      return <Row key={name} disabled={disabled} title={<>{linkKind(view, name)}{plays ? " · Plays by default" : ""}</>} details={`${resolutionName(link.release)} · ${bytes(link.fileSize ?? link.size)}${chosen(link)}`} release={link.release}
        side={!plays ? "" : !problem ? "OK" : kept ? "Kept by you" : problemText(problem)} tone={!plays || kept ? "muted" : problem ? problemTone(problem) : "ok"} onOpen={() => open({ name: "item", target: { ...base, version: versionOf(name, link) } })} />;
    })}</ul></>;
}

/** One pack, season, episode or movie version, with everything that can be done to it. */
function ItemPane({ view, today, disabled, reporting, setReporting, open, find, report, change, checkAudio, keep, makeDefault, setEdition, target, checking }: Shared & { target: LinkTarget; checking: boolean }) {
  const movie = view.mediaType === "movie", single = movie || target.episode != null;
  const scope = movie ? [] : episodesOf(view, target.seasons ?? []).filter(episode => target.episode == null || episode.episode === target.episode);
  const summary = movie ? null : summarise(view, target.seasons ?? [], today);
  const name = movie ? Object.keys(view.links).find(key => versionOf(key, view.links[key]) === target.version) ?? null : target.episode != null ? scope[0]?.link ?? null : summary!.link;
  const link = name ? view.links[name] : null;
  const plays = movie && view.movie?.plays === name;
  const problems = new Set<LinkProblem>(movie ? plays && view.movie!.problem ? [view.movie!.problem] : [] : scope.flatMap(episode => episode.link && episode.problem ? [episode.problem] : []));
  const warnings = link ? [...problems].filter(problem => !link.kept.includes(problem)) : [], kept = link ? [...problems].filter(problem => link.kept.includes(problem)) : [];
  const state = target.episode != null && scope[0] ? episodeState(view, scope[0], today) : null;
  const linkedSeasons = name && !movie ? view.seasons.filter(season => season.episodes.some(episode => episode.link === name)).map(season => season.season) : [];
  const linkCount = movie ? Number(Boolean(link)) : new Set(scope.flatMap(episode => episode.link ?? [])).size;
  const wider = link && !movie && link.episodes > scope.filter(episode => episode.link === name).length;
  const others = view.others.filter(item => scope.some(episode => episode.key === item.key));
  const back: Pane = target.episode != null ? { name: "item", target: { ...target, episode: undefined } } : { name: "overview" };
  const unaired = target.episode != null && !link && Boolean(!scope[0]?.aired || scope[0].aired > today);
  const standard = !movie || !link || ["theatrical", "unknown"].includes(link.edition ?? "unknown");
  const label = targetName(target);
  return <>
    {(target.episode != null || movie || (target.seasons?.length ?? 0) > 1) && <button type="button" className={`${styles.plain} ${styles.back}`} disabled={disabled} onClick={() => open(back)}>&larr; {target.episode != null ? `Season ${target.seasons![0]}` : movie ? "Saved versions" : "Overview"}</button>}
    <h3>{movie ? name ? linkKind(view, name) : "Saved version" : target.episode != null ? <>Episode {target.episode}{scope[0]?.name && <span className={styles.muted}> {scope[0].name}</span>}</> : seasonsName(target.seasons!)}</h3>
    <div className={styles.card}>
      <div className={`${styles.bar} ${styles.spread}`}><strong className={`${styles.name} ${styles.grow}`}>{link ? link.release : linkCount ? `${linkCount} separate ${linkCount === 1 ? "link" : "links"}` : "No link saved"}</strong>
        <span className={styles[state?.tone ?? (movie ? warnings.length ? problemTone(warnings[0]) : "ok" : summary!.tone)]}>{state?.text ?? (movie ? !plays ? "" : warnings.length ? problemText(warnings[0]) : kept.length ? "Kept by you" : "OK" : warnings.length === 1 && link ? problemText(warnings[0]) : summaryText(summary!))}</span></div>
      <p className={styles.muted}>{link && name ? `${linkDetails(view, name)}${chosen(link)}` : linkCount ? `${summary!.linked} of ${summary!.aired} aired episodes linked` : unaired ? "Novi looks for it once it airs." : "Novi searches when you press Play."}</p>
      {link?.audio && <p className={styles.muted}>Audio: {audioText(link.audio)}{link.episodes > 1 ? " One episode was checked as a sample." : ""}</p>}
      {reporting && link ? <><p className={styles.gap}>What is wrong with it? Novi blocks this copy for {label} and looks for another.</p><div className={styles.footer}>{reportReasons(movie).map(reason => <button type="button" key={reason} disabled={disabled} onClick={() => void report(target, reason)}>{reason}</button>)}<button type="button" className={styles.plain} disabled={disabled} onClick={() => setReporting(false)}>Cancel</button></div></>
        : !unaired && <div className={styles.footer}>
          {standard && <button type="button" className={styles.primary} disabled={disabled} onClick={() => void find(target)}>{link ? "Find a better link" : single ? "Find a link" : "Find a pack"}</button>}
          <button type="button" disabled={disabled} onClick={() => open({ name: "pick", target })}>Choose manually</button>
          {link && <><button type="button" disabled={disabled} title="Adds the release to TorBox if it is not there" onClick={() => void checkAudio(target)}>Check audio</button><button type="button" disabled={disabled} onClick={() => setReporting(true)}>Report a problem</button></>}
          {linkCount > 0 && <button type="button" disabled={disabled} onClick={() => { void change("Removing…", `Removed. Novi searches the next time you play ${label}.`, target, { action: "remove" }); }}>Remove</button>}
          {link?.source === "manual" && standard && <button type="button" className={styles.plain} disabled={disabled} onClick={() => void change("Saving…", "Novi can now replace this link when it finds a better one.", target, { action: "release" })}>Let Novi manage it</button>}
        </div>}
      {link && !reporting && warnings.filter(keepable).map(problem => <p key={problem} className={`${styles.muted} ${styles.gap}`}>{problemText(problem)}. Happy with it? <button type="button" className={styles.plain} disabled={disabled} onClick={() => void keep(target, link, problem, true)}>Keep anyway</button></p>)}
      {link && kept.map(problem => <p key={problem} className={`${styles.muted} ${styles.gap}`}>You kept this despite: {problemText(problem).toLowerCase()}. <button type="button" className={styles.plain} disabled={disabled} onClick={() => void keep(target, link, problem, false)}>Show the warning again</button></p>)}
    </div>
    {movie && link && (plays ? <p className={`${styles.muted} ${styles.gap}`}>This version plays by default.</p> : <div className={styles.footer}><button type="button" disabled={disabled} onClick={() => void makeDefault(link)}>Play this version by default</button></div>)}
    {movie && link?.source === "manual" && <div className={styles.filters}><div role="group" aria-label="Edition"><span aria-hidden="true">Edition</span>{EDITIONS.map(edition => <button type="button" key={edition} disabled={disabled} aria-pressed={link.edition === edition} onClick={() => { if (link.edition !== edition) void setEdition(link, edition); }}>{editionNames[edition]}</button>)}</div></div>}
    {!movie && linkCount > 1 && target.episode == null && <p className={`${styles.muted} ${styles.gap}`}>To report a bad copy, open its episode.</p>}
    {wider && linkedSeasons.length > 0 && <p className={`${styles.muted} ${styles.gap}`}>Changes here affect only {label.toLowerCase()}. This pack is used for {seasonsName(linkedSeasons)}. {linkedSeasons.join() !== target.seasons?.join() && <button type="button" className={styles.plain} disabled={disabled} onClick={() => open({ name: "item", target: { mediaType: view.mediaType, tvdbId: view.tvdbId, seasons: linkedSeasons } })}>Open all of them</button>}</p>}
    {others.length > 0 && <><h3 className={styles.gap}>Other saved versions</h3><ul className={styles.list}>{others.map(item => <li key={item.id}><div className={styles.plainRow}><span className={`${styles.grow} ${styles.name}`}>{target.episode == null ? `Episode ${item.key % 10000}: ` : ""}{item.release}</span><button type="button" disabled={disabled} onClick={() => void change("Removing…", "Removed that version.", target, { action: "remove-version", id: item.id })}>Remove</button></div></li>)}</ul></>}
    {checking && !disabled && <p role="status" className={`${styles.muted} ${styles.gap}`}>Checking links&hellip;</p>}
    {!single && ((target.seasons?.length ?? 0) > 1
      ? <ul className={styles.list}>{target.seasons!.map(season => { const item = summarise(view, [season], today); return <Row key={season} disabled={disabled} title={`Season ${season}`} details={`${item.aired} ${item.aired === 1 ? "episode" : "episodes"}`} side={summaryText(item)} tone={item.tone} onOpen={() => open({ name: "item", target: { ...target, seasons: [season] } })} />; })}</ul>
      : <ul className={styles.list}>{scope.map(episode => <EpisodeRow key={episode.key} view={view} episode={episode} today={today} disabled={disabled} packed={Boolean(link)} onOpen={() => open({ name: "item", target: { ...target, episode: episode.episode } })} />)}</ul>)}
  </>;
}

function EpisodeRow({ view, episode, today, disabled, packed, onOpen }: { view: TitleView; episode: Episode; today: string; disabled: boolean; packed: boolean; onOpen: () => void }) {
  const state = episodeState(view, episode, today), link = episode.link ? view.links[episode.link] : null;
  if (!link && (!episode.aired || episode.aired > today)) return <li><div className={styles.plainRow}><span className={styles.muted}>{episode.episode}. {episode.name}</span><span className={styles.muted}>{state.text}</span></div></li>;
  return <Row disabled={disabled} title={`${episode.episode}. ${episode.name}`} details={!link ? "" : link.episodes === 1 ? `${linkDetails(view, episode.link!)}${chosen(link)}` : packed ? "" : `From a pack · ${resolutionName(link.release)}${chosen(link)}`} side={state.text} tone={state.tone} onOpen={onOpen} />;
}
