"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { TitleView } from "@/modules/acquisition/link-review";
import type { PreparedRelease, ReleaseOption, ReleaseSearch } from "@/modules/acquisition/release-picker";
import { EDITIONS, type Edition } from "@/modules/acquisition/saved-media-types";
import { mediaRequest, savedVersionsEndpoint, type AccountTorrent } from "./saved-media-workflow";
import { audioText, bytes, editionNames, emptyFilter, episodesOf, fitLabels, pickReleases, releaseScope, resolutionName, targetName, type LinkTarget, type PickerFilter, type Post } from "./title-links-workflow";
import styles from "./title-links.module.css";

type Source = "search" | "magnet" | "account";
type Audio = { languages: string[]; english: boolean | null };
const message = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Try again.";
const wait = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds));

function Choices<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: ReadonlyArray<readonly [T, string]>; onChange: (value: T) => void }) {
  return <div role="group" aria-label={label}><span aria-hidden="true">{label}</span>{options.map(([id, name]) => <button type="button" key={id} aria-pressed={value === id} onClick={() => onChange(id)}>{name}</button>)}</div>;
}

/** Finds a release for one target and reviews its files before saving. */
export function ReleasePicker({ view, target, today, post, backLabel, onBack, onSaved }: {
  view: TitleView; target: LinkTarget; today: string; post: Post; backLabel: string; onBack: () => void; onSaved: (result: { changeId: string | null; keys: number[] }) => void;
}) {
  const movie = target.mediaType === "movie";
  const [source, setSource] = useState<Source>("search"), [filter, setFilter] = useState<PickerFilter>(emptyFilter);
  const [releases, setReleases] = useState<ReleaseOption[]>([]), [failed, setFailed] = useState<string[]>([]), [searching, setSearching] = useState("");
  const [magnet, setMagnet] = useState(""), [account, setAccount] = useState<{ query: string; downloads: AccountTorrent[]; total: number } | null>(null), [accountQuery, setAccountQuery] = useState("");
  const [preparing, setPreparing] = useState(""), [prepared, setPrepared] = useState<PreparedRelease | null>(null), [error, setError] = useState("");
  const live = useRef(true), searches = useRef(0);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const base = useMemo(() => ({ mediaType: target.mediaType, tvdbId: target.tvdbId, ...(target.seasons ? { seasons: target.seasons } : {}), ...(target.episode != null ? { episode: target.episode } : {}) }), [target]);

  /** One request per search: what was asked for, then wider packs that include it. */
  async function search(steps: Array<[string, object]>, keep = false) {
    const run = ++searches.current, current = () => live.current && run === searches.current;
    setError(""); if (!keep) { setReleases([]); setFailed([]); }
    for (const [text, extra] of steps) {
      setSearching(text);
      try {
        const result = await post<ReleaseSearch>({ action: "search", ...base, ...extra });
        if (!current()) return;
        setReleases(old => [...old, ...result.releases.filter(item => !old.some(other => other.hash === item.hash))]);
        setFailed(old => [...new Set([...old, ...result.failed])]);
      } catch (reason) { if (!current()) return; setError(message(reason)); }
    }
    setSearching("");
  }
  const steps = (force = false): Array<[string, object]> => {
    const again = force ? { force } : {};
    if (movie) return [["Searching for releases…", again]];
    if (target.episode != null) return [["Searching for this episode…", again], ["Searching for season packs…", { ...again, episode: undefined }]];
    return [...(target.seasons?.length === 1 ? [["Searching for season packs…", again] as [string, object]] : []), ["Searching for packs of several seasons…", { ...again, wide: true }]];
  };
  // Start with the obvious search; the picker is opened to see results.
  // eslint-disable-next-line react-hooks/exhaustive-deps, react-hooks/set-state-in-effect
  useEffect(() => { void search(steps()); }, []);

  function chooseEdition(edition: PickerFilter["edition"]) {
    setFilter(old => ({ ...old, edition }));
    // Other cuts are rarely in the ordinary results, so ask for them by name once.
    if (edition !== "any" && edition !== "unknown" && edition !== "theatrical" && !releases.some(item => item.edition === edition) && !searching) void search([[`Searching for ${editionNames[edition]} releases…`, { edition }]], true);
  }
  async function browse() {
    setError(""); setSearching("Reading your TorBox downloads…");
    try {
      const result = await mediaRequest<{ downloads: AccountTorrent[]; total: number }>(`${savedVersionsEndpoint}?mode=account&q=${encodeURIComponent(accountQuery.trim())}&page=0`);
      if (live.current) setAccount({ query: accountQuery.trim(), ...result });
    } catch (reason) { if (live.current) setError(message(reason)); }
    if (live.current) setSearching("");
  }
  async function prepare(name: string, from: { magnet: string } | { torrentId: number }) {
    setError(""); setPreparing(name);
    try {
      let next: typeof from = from;
      for (let attempt = 0; attempt < 8; attempt++) {
        const result = await post<PreparedRelease | { preparing: number | null }>({ action: "prepare", ...base, ...next });
        if (!live.current) return;
        if (!("preparing" in result)) { setPrepared(result); break; }
        if (result.preparing) next = { torrentId: result.preparing };
        if (attempt === 7) setError("TorBox is still preparing this release. Try it again from My TorBox in a minute.");
        else await wait(2500);
      }
    } catch (reason) { if (live.current) setError(message(reason)); }
    if (live.current) setPreparing("");
  }

  if (prepared) return <ReleaseReview view={view} target={target} today={today} post={post} prepared={prepared} onBack={() => setPrepared(null)} onSaved={onSaved} />;
  const { shown, over } = pickReleases(releases, filter, target);
  const replacing = movie && target.version;
  return <>
    <button type="button" className={`${styles.plain} ${styles.back}`} onClick={onBack}>&larr; {backLabel}</button>
    <h3>{movie ? replacing ? "Choose a replacement" : "Add version" : `Choose a link for ${targetName(target)}`}</h3>
    <div className={`${styles.choices} ${styles.gap}`} role="group" aria-label="Where to look">{([["search", "Search releases"], ["magnet", "Paste magnet"], ["account", "My TorBox"]] as const).map(([id, name]) => <button type="button" key={id} aria-pressed={source === id} disabled={Boolean(preparing)} onClick={() => { setSource(id); setError(""); if (id === "account" && !account) void browse(); }}>{name}</button>)}</div>
    {error && <p role="alert" className={`${styles.notice} ${styles.error}`}>{error}</p>}
    {preparing && <p role="status" className={styles.notice}>Adding {preparing} to TorBox and reading its files&hellip;</p>}
    {source === "search" && <>
      <div className={styles.filters}>
        {movie ? <Choices label="Edition" value={filter.edition} options={[["any", "Any"], ...EDITIONS.map(id => [id, editionNames[id]] as const)]} onChange={chooseEdition} />
          : <Choices label="Type" value={filter.kind} options={[["any", "Any"], ["seasons", "Multi-season"], ["season", "Season pack"], ...(target.episode != null ? [["episode", "Single episode"] as const] : [])]} onChange={kind => setFilter(old => ({ ...old, kind }))} />}
        <Choices label="Resolution" value={filter.resolution} options={[["any", "Any"], ["2160p", "4K"], ["1080p", "1080p"], ["720p", "720p"]]} onChange={resolution => setFilter(old => ({ ...old, resolution }))} />
        <Choices label="Sort by" value={filter.sort} options={[["best", "Best match"], ["small", "Smallest"], ["large", "Largest"]]} onChange={sort => setFilter(old => ({ ...old, sort }))} />
      </div>
      <div className={styles.bar}>
        <label className={styles.check}><input type="checkbox" checked={filter.cached} onChange={event => setFilter(old => ({ ...old, cached: event.target.checked }))} />Cached only</label>
        {over > 0 && <label className={styles.check}><input type="checkbox" checked={filter.over} onChange={event => setFilter(old => ({ ...old, over: event.target.checked }))} />Show {over} over the size limit</label>}
        <button type="button" className={styles.plain} disabled={Boolean(searching || preparing)} title="Uses fresh results where a source allows it" onClick={() => void search(steps(true))}>Search again</button>
      </div>
      <p role="status" className={`${styles.muted} ${styles.gap}`}>{searching || `${shown.length} ${shown.length === 1 ? "release" : "releases"}`}{!searching && failed.length > 0 && ` · ${failed.length} ${failed.length === 1 ? "source" : "sources"} did not answer: ${failed.join(", ")}`}</p>
      {!searching && !shown.length && !error && <p className={styles.gap}>{releases.length ? <>No releases match these filters. <button type="button" className={styles.plain} onClick={() => setFilter({ ...emptyFilter, cached: false, over: true })}>Show all {releases.length}</button></> : "Nothing was found. Try again later, or paste a magnet."}</p>}
      <ul className={styles.list}>{shown.map(item => {
        const [fit, tone] = item.blocked ? ["Blocked by you", "danger"] as const : !item.cached ? ["Not cached", "warning"] as const : fitLabels[item.fit];
        return <li key={item.hash}><button type="button" className={styles.rowButton} disabled={Boolean(preparing) || !item.cached || item.fit === "over"} onClick={() => void prepare(item.release, { magnet: item.magnet })}>
          <span className={styles.rowMain}><strong className={styles.name}>{item.release}</strong><span className={styles.muted}>{[releaseScope(item), resolutionName(item.release), bytes(item.size), item.perHour ? `${item.perHour} GB/hr` : "", item.current ? "In use" : ""].filter(Boolean).join(" · ")}</span></span>
          <span className={`${styles.rowSide} ${styles[tone]}`}>{fit}</span></button></li>;
      })}</ul>
    </>}
    {source === "magnet" && <form className={styles.gap} onSubmit={event => { event.preventDefault(); void prepare("this release", { magnet: magnet.trim() }); }}>
      <label className={styles.field}>Magnet link<input type="text" required maxLength={8192} value={magnet} onChange={event => setMagnet(event.target.value)} placeholder="magnet:?xt=urn:btih:..." /></label>
      <p className={`${styles.muted} ${styles.gap}`}>TorBox must already have it cached. You review its files before anything is saved.</p>
      <div className={styles.footer}><button className={styles.primary} disabled={Boolean(preparing)}>Check files</button></div>
    </form>}
    {source === "account" && <>
      <form className={`${styles.bar} ${styles.gap}`} onSubmit={event => { event.preventDefault(); void browse(); }}><input type="text" className={styles.grow} aria-label="Search your TorBox downloads" placeholder="Search your TorBox downloads" maxLength={150} value={accountQuery} onChange={event => setAccountQuery(event.target.value)} /><button disabled={Boolean(searching)}>Search</button></form>
      <p role="status" className={`${styles.muted} ${styles.gap}`}>{searching || (account ? account.total > account.downloads.length ? `First ${account.downloads.length} of ${account.total}. Search to narrow them down.` : `${account.total} ${account.total === 1 ? "download" : "downloads"}` : "")}</p>
      <ul className={styles.list}>{account?.downloads.map(item => <li key={item.id}><button type="button" className={styles.rowButton} disabled={Boolean(preparing)} onClick={() => void prepare(item.name, { torrentId: item.id })}><span className={styles.rowMain}><strong className={styles.name}>{item.name}</strong><span className={styles.muted}>{bytes(item.size)}{item.airlocked ? " · AirLock protected" : ""}</span></span><span className={styles.rowSide}>{item.ready ? "Ready" : "Preparing"}</span></button></li>)}</ul>
    </>}
  </>;
}

/** Shows which file each episode gets, and the file's real audio, before saving. */
function ReleaseReview({ view, target, today, post, prepared, onBack, onSaved }: { view: TitleView; target: LinkTarget; today: string; post: Post; prepared: PreparedRelease; onBack: () => void; onSaved: (result: { changeId: string | null; keys: number[] }) => void }) {
  const movie = target.mediaType === "movie";
  const wanted = useMemo(() => new Set(movie ? [0] : episodesOf(view, target.seasons ?? view.seasons.map(season => season.season)).filter(episode => (target.episode == null || episode.episode === target.episode) && episode.aired && episode.aired <= today).map(episode => episode.key)), [view, target, today, movie]);
  const asked = prepared.matches.filter(match => wanted.has(match.key)), wider = prepared.matches.length > asked.length;
  const [all, setAll] = useState(!asked.length), [skipped, setSkipped] = useState<Set<number>>(new Set());
  const [movieFile, setMovieFile] = useState(prepared.movieFile);
  const detected = prepared.files.find(file => file.id === movieFile)?.edition;
  const [edition, setEdition] = useState<Edition>(detected && detected !== "unknown" ? detected : target.version ? (view.links[target.version]?.edition as Edition | undefined) ?? "unknown" : "unknown");
  const replaced = target.version ? view.links[target.version] ?? Object.values(view.links).find(link => link.source === target.version) : undefined;
  const [makeDefault, setMakeDefault] = useState(!target.version || Boolean(replaced && view.movie?.plays && view.links[view.movie.plays] === replaced));
  const [protect, setProtect] = useState(false), [audio, setAudio] = useState<Audio | "checking" | "unknown">("checking"), [saving, setSaving] = useState(false), [error, setError] = useState("");
  const matches = all ? prepared.matches : asked, chosen = matches.filter(match => !skipped.has(match.key));
  const sample = movie ? movieFile : (asked[0] ?? prepared.matches[0])?.fileId ?? null;
  const fileName = (id: number | null) => prepared.files.find(file => file.id === id)?.name.split(/[\\/]/).at(-1) ?? "";
  const missing = wanted.size - asked.length, shared = chosen.filter(match => match.shared);
  const byHand = chosen.filter(match => { const link = view.seasons.flatMap(season => season.episodes).find(episode => episode.key === match.key)?.link; return link && view.links[link].source === "manual" && view.links[link].hash !== prepared.hash; }).length;

  useEffect(() => {
    if (sample === null) return;
    let stopped = false;
    post<Audio>({ action: "file-audio", mediaType: target.mediaType, tvdbId: target.tvdbId, torrentId: prepared.torrentId, fileId: sample })
      .then(result => { if (!stopped) setAudio(result); }).catch(() => { if (!stopped) setAudio("unknown"); });
    return () => { stopped = true; };
  }, [post, prepared.torrentId, sample, target.mediaType, target.tvdbId]);

  async function save() {
    setSaving(true); setError("");
    try {
      const result = await post<{ changeId: string | null; keys: number[] }>({ action: "save", mediaType: target.mediaType, tvdbId: target.tvdbId, torrentId: prepared.torrentId,
        ...(movie ? { edition, makeDefault, mappings: [{ fileId: movieFile }], ...(target.version ? { replace: replaced?.id ?? "automatic" } : {}) } : { mappings: chosen.map(({ fileId, season, episode }) => ({ fileId, season, episode })) }) });
      // Protection is separate, so a failure here must not hide that the link was saved.
      if (protect && !prepared.airlocked) await mediaRequest(savedVersionsEndpoint, { action: "airlock", torrentId: prepared.torrentId, protect: true }).catch(() => {});
      onSaved(result);
    } catch (reason) { setError(message(reason)); setSaving(false); }
  }
  return <>
    <button type="button" className={`${styles.plain} ${styles.back}`} disabled={saving} onClick={onBack}>&larr; Results</button>
    <h3>Review and save</h3>
    <p className={`${styles.name} ${styles.gap}`}><strong>{prepared.release}</strong></p>
    <p className={styles.muted}>{resolutionName(prepared.release)} &middot; {bytes(prepared.size)}</p>
    {sample !== null && <p role="status" className={styles.notice}><span>{audio === "checking" ? "Checking audio…" : audio === "unknown" ? "TorBox could not read this file's audio. Play it once after saving to be sure." : <>Audio: {audioText(audio)}{!movie && prepared.matches.length > 1 ? " Checked one episode as a sample." : ""}</>}</span></p>}
    {error && <p role="alert" className={`${styles.notice} ${styles.error}`}>{error}</p>}
    {movie ? <>
      <div className={styles.filters}><Choices label="Edition" value={edition} options={EDITIONS.map(id => [id, editionNames[id]] as const)} onChange={setEdition} /></div>
      <p className={styles.muted}>{detected && detected !== "unknown" ? "Read from the file name. Change it if it is wrong." : "The file name does not say which cut this is."}</p>
      <h3 className={styles.gap}>File</h3>
      <ul className={styles.files} role="radiogroup" aria-label="Movie file">{prepared.files.map(file => <li key={file.id}><label className={styles.check}><input type="radio" name="movie-file" checked={movieFile === file.id} onChange={() => { setMovieFile(file.id); setAudio("checking"); if (file.edition !== "unknown") setEdition(file.edition); }} /><span className={styles.name}>{file.name.split(/[\\/]/).at(-1)} <span className={styles.muted}>{bytes(file.size)}</span></span></label></li>)}</ul>
      <label className={`${styles.check} ${styles.gap}`}><input type="checkbox" checked={makeDefault} onChange={event => setMakeDefault(event.target.checked)} />Play this version by default</label>
    </> : <>
      {wider && asked.length > 0 && <><h3 className={styles.gap}>Use this pack for</h3><div className={`${styles.choices} ${styles.gap}`} role="group" aria-label="Use this pack for"><button type="button" aria-pressed={!all} onClick={() => setAll(false)}>Only {targetName(target)} ({asked.length})</button><button type="button" aria-pressed={all} onClick={() => setAll(true)}>Everything it holds ({prepared.matches.length} episodes)</button></div></>}
      {!prepared.matches.length && <p className={styles.notice}>No file in this release matches an aired episode of {view.name}.</p>}
      {prepared.matches.length > 0 && !asked.length && <p className={styles.notice}>This release does not include {targetName(target)}. Saving uses it for the episodes below.</p>}
      {asked.length > 0 && missing > 0 && <p className={styles.notice}>{missing} {missing === 1 ? "episode is" : "episodes are"} not in this release and will keep the current link.</p>}
      {shared.length > 0 && <p className={`${styles.notice} ${styles.warning}`}>{shared.length} {shared.length === 1 ? "episode shares" : "episodes share"} a file with another. Later episodes in a file start at its beginning.</p>}
      {byHand > 0 && <p className={`${styles.notice} ${styles.warning}`}>This also replaces {byHand} {byHand === 1 ? "link" : "links"} you chose yourself.</p>}
      {matches.length > 0 && <><h3 className={styles.gap}>Matched files</h3><p className={styles.muted}>{chosen.length} of {matches.length} will be saved. Untick any you don&apos;t want.</p>
        <ul className={styles.files}>{matches.map(match => <li key={match.key}><label className={styles.check}><input type="checkbox" aria-label={`Save season ${match.season}, episode ${match.episode}`} checked={!skipped.has(match.key)} onChange={() => setSkipped(old => { const next = new Set(old); if (!next.delete(match.key)) next.add(match.key); return next; })} /><span className={styles.name}><strong>S{String(match.season).padStart(2, "0")}E{String(match.episode).padStart(2, "0")}</strong> <span className={styles.muted}>{fileName(match.fileId)}</span></span></label></li>)}</ul></>}
    </>}
    {!prepared.airlocked && <label className={`${styles.check} ${styles.gap}`}><input type="checkbox" checked={protect} onChange={event => setProtect(event.target.checked)} />Protect this download in TorBox (AirLock)</label>}
    <p className={`${styles.muted} ${styles.gap}`}>Novi keeps your choice: searches never replace it. Opening this page added the release to your TorBox.</p>
    <div className={styles.save}><button type="button" className={styles.primary} disabled={saving || (movie ? movieFile === null : !chosen.length)} onClick={() => void save()}>{saving ? "Saving…" : "Save link"}</button><button type="button" disabled={saving} onClick={onBack}>Cancel</button></div>
  </>;
}
