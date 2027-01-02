import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import styles from "../../../app/settings/saved-media.module.css";

type MediaType = "movie" | "series";
interface Title { mediaType: MediaType; tvdbId: number; scope?: number; name: string; year: string | null }
interface LinkResult extends Title { problem?: string; release?: string; previous?: string; status?: string; detail?: string }
interface Job {
    kind: "audit" | "retry" | null; running: boolean; done: number; total: number; current: string | null;
    results: LinkResult[]; summary?: { checked: number; unchecked: number; manual: number } | null; error: string | null;
}

const endpoint = "/api/v1/curation/cleanup";
const problems: Record<string, string> = {
    theater: "Theater recording or pre-release copy", "3d": "3D copy", rifftrax: "RiffTrax commentary version",
    language: "Not an English release, so Novi skips it", uncached: "No longer cached in TorBox", file: "No file matches the title, so Novi skips this link",
    mixed: "May not start in English", fallback: "Lower quality than the preset wants. Novi plays it until a better copy appears",
    over: "Over the size limit, so Novi searches first",
};
const outcomes: Record<string, string> = {
    replaced: "New link saved", added: "First link saved", kept: "Nothing better found. Current link kept.", none: "No cached release found",
    busy: "Search sources were busy. Try again later.", manual: "Skipped. You saved a version by hand.",
    changed: "The saved link changed during the search. Nothing was replaced.", unreleased: "Not released yet", failed: "The search failed",
};
const keyOf = (item: Title) => `${item.mediaType}:${item.tvdbId}:${item.scope ?? "all"}`;
const label = (item: Title) => `${item.name}${item.year ? ` (${item.year})` : ""}${item.mediaType === "series" && item.scope
    ? ` · Season ${Math.floor(item.scope / 10000)}${item.scope % 10000 ? `, episode ${item.scope % 10000}` : ""}` : ""}`;

async function call<T>(body?: object): Promise<T> {
    const response = await fetch(endpoint, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined);
    const result = await response.json().catch(() => ({})) as T & { detail?: string };
    if (!response.ok) throw new Error(result.detail ?? "The local service did not respond.");
    return result;
}

/** Checks saved automatic links and finds new ones for flagged or chosen titles. */
export function LinkCleanup({ active }: { active: boolean }) {
    const [job, setJob] = useState<Job | null>(null);
    const [flagged, setFlagged] = useState<LinkResult[]>([]);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [added, setAdded] = useState<Title[]>([]);
    const [entry, setEntry] = useState("");
    const [mediaType, setMediaType] = useState<MediaType>("movie");
    const [resolving, setResolving] = useState(false);
    const [error, setError] = useState("");
    const seenAudit = useRef(false);

    const receive = useCallback((next: Job) => {
        setJob(next);
        if (next.kind !== "audit") return;
        if (next.running) seenAudit.current = false;
        else if (!seenAudit.current) {
            seenAudit.current = true;
            setFlagged(next.results);
            setSelected(new Set(next.results.map(keyOf)));
        }
    }, []);
    const running = job?.running ?? false;
    useEffect(() => {
        if (!active) return;
        let stopped = false;
        const load = () => call<Job>().then(next => { if (!stopped) receive(next); }).catch(reason => { if (!stopped) setError((reason as Error).message); });
        void load();
        if (!running) return () => { stopped = true; };
        const timer = setInterval(load, 1500);
        return () => { stopped = true; clearInterval(timer); };
    }, [active, running, receive]);

    async function act(body: object) {
        setError("");
        try { receive(await call<Job>(body)); return true; } catch (reason) { setError((reason as Error).message); return false; }
    }
    async function add(event: FormEvent) {
        event.preventDefault();
        if (resolving) return;
        setResolving(true); setError("");
        try {
            const title = await call<Title>({ action: "resolve", title: entry.trim(), mediaType });
            setAdded(current => current.some(item => keyOf(item) === keyOf(title)) ? current : [...current, title]);
            setEntry("");
        } catch (reason) { setError((reason as Error).message); }
        finally { setResolving(false); }
    }
    async function retry(items: Title[], done: () => void) {
        if (await act({ action: "retry", targets: items.map(({ mediaType, tvdbId, scope, name }) => ({ mediaType, tvdbId, scope, name })) })) done();
    }
    const chosen = flagged.filter(item => selected.has(keyOf(item)));
    const results = job?.kind === "retry" ? job.results : [];

    return <div className={styles.manager}>
        <p className={styles.help}>Finds new links for titles whose automatic link is a poor copy or no longer works. Replacements are saved straight away. Titles with a version you saved by hand are never changed.</p>
        {error && <p role="alert">{error}</p>}
        {job?.error && <p role="alert">{job.error}</p>}
        {running && <div className={styles.inline} role="status">
            <span>{job?.kind === "audit" ? `Checking saved links${job.total ? ` (${job.done} of ${job.total})` : ""}…` : `Searching ${job?.current ?? ""} (${Math.min((job?.done ?? 0) + 1, job?.total ?? 0)} of ${job?.total})…`}</span>
            <button type="button" onClick={() => void act({ action: "stop" })}>Stop</button>
        </div>}

        <h3>Retry specific titles</h3>
        <form className={styles.inline} onSubmit={add}>
            <label>Title, TheTVDB ID or link<input value={entry} onChange={event => setEntry(event.target.value)} required maxLength={200} placeholder="Smile (2022), 338011 or a thetvdb.com link" /></label>
            <label className="cleanup-type">Type<select value={mediaType} onChange={event => setMediaType(event.target.value as MediaType)}><option value="movie">Movie</option><option value="series">TV show</option></select></label>
            <button disabled={resolving}>{resolving ? "Finding…" : "Add"}</button>
        </form>
        {added.length > 0 && <>
            <ul className="cleanup-list">{added.map(item => <li key={keyOf(item)}>
                <span><strong>{label(item)}</strong><small>{item.mediaType === "movie" ? "Movie" : "TV show"} · TheTVDB {item.tvdbId}</small></span>
                <button type="button" aria-label={`Remove ${item.name}`} onClick={() => setAdded(current => current.filter(other => other !== item))}>Remove</button>
            </li>)}</ul>
            <button type="button" disabled={running} onClick={() => void retry(added, () => setAdded([]))}>Find new links ({added.length})</button>
        </>}

        <div className={`${styles.heading} cleanup-attention`}>
            <h3>Links that need attention</h3>
            <button type="button" disabled={running} onClick={() => void act({ action: "audit" })}>Check saved links</button>
        </div>
        {job?.kind === "audit" && !running && job.summary && <p role="status">Checked {job.summary.checked} links. {flagged.length} need attention{job.summary.unchecked ? `, ${job.summary.unchecked} could not be checked` : ""}{job.summary.manual ? `, ${job.summary.manual} skipped because you saved a version by hand` : ""}.</p>}
        {flagged.length > 0 && <>
            <ul className="cleanup-list">{flagged.map(item => <li key={keyOf(item)}>
                <label><input type="checkbox" checked={selected.has(keyOf(item))} onChange={() => setSelected(current => {
                    const next = new Set(current);
                    if (!next.delete(keyOf(item))) next.add(keyOf(item));
                    return next;
                })} /><span><strong>{label(item)}</strong><small>{problems[item.problem ?? ""] ?? item.problem}</small><small>{item.release}</small></span></label>
            </li>)}</ul>
            <button type="button" disabled={running || !chosen.length} onClick={() => void retry(chosen, () => setFlagged(current => current.filter(item => !selected.has(keyOf(item)))))}>Retry flagged ({chosen.length})</button>
        </>}

        {results.length > 0 && <>
            <h3 className="cleanup-results">Results</h3>
            <ul className="cleanup-list">{results.map((item, index) => <li key={`${keyOf(item)}:${index}`}>
                <span><strong>{label({ ...item, name: item.name ?? `TheTVDB ${item.tvdbId}` })}</strong>
                    <small>{outcomes[item.status ?? ""] ?? item.status}{item.detail ? ` ${item.detail}` : ""}{item.problem && (item.status === "replaced" || item.status === "kept") ? ` ${problems[item.problem]}.` : ""}</small>
                    {item.release && <small>{item.release}</small>}</span>
            </li>)}</ul>
        </>}
    </div>;
}
