import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { Button as AriaButton, Checkbox as AriaCheckbox, Input, Label, TextField } from "react-aria-components";
import { Check, ChevronDown, Folder, Moon01, Sun } from "@untitledui/icons";
import { SavedVersionsPanel, type ServiceSnapshot } from "./saved-versions";

type Tab = "scan" | "saved";
const tabKey = "novi-curation-tab";
function savedTab(): Tab {
    try { return localStorage.getItem(tabKey) === "saved" ? "saved" : "scan"; } catch { return "scan"; }
}

interface Snapshot {
    savedVersions: ServiceSnapshot;
    config: string | null;
    dark: boolean;
    status: string;
    currentScan: string | null;
    busy: boolean;
    log: string[];
    devLast: boolean;
    productionLast: boolean;
    reviews: { target: string; items: PackReview[] } | null;
}

interface PackReview {
    id: number;
    title: string;
    pack: string;
    currentPack: string;
    current: number;
    gaps: number;
    total: number;
    missing: number;
    seasons?: string;
    currentSeasons?: string;
    example?: string;
    currentExample?: string;
}

const initial: Snapshot = {
    config: null, dark: true, status: "Ready", currentScan: null, busy: false, log: [], devLast: false, productionLast: false, reviews: null,
    savedVersions: { target: null, state: "idle", message: null },
};

function send(request: object) {
    (window as Window & { ipc?: { postMessage: (message: string) => void } }).ipc?.postMessage(JSON.stringify(request));
}

// Local variants of Untitled UI React's React Aria button and checkbox patterns.
function Button({ variant = "secondary", className, ...props }: ComponentProps<typeof AriaButton> & { variant?: "primary" | "secondary" | "tertiary" }) {
    return <AriaButton {...props} className={["button", variant, className].filter(Boolean).join(" ")} />;
}

function Checkbox({ children, ...props }: Omit<ComponentProps<typeof AriaCheckbox>, "children"> & { children: string }) {
    return <AriaCheckbox {...props} className="checkbox">
        <span className="checkbox-box" aria-hidden="true"><Check size={13} /></span>
        {children}
    </AriaCheckbox>;
}

function Select({ label, ...props }: ComponentProps<"select"> & { label: string }) {
    return <label className="field">
        <span>{label}</span>
        <span className="select-control"><select {...props} /><ChevronDown size={16} aria-hidden="true" /></span>
    </label>;
}

function Count({ label, value, onChange, isDisabled }: { label: string; value: string; onChange: (value: string) => void; isDisabled: boolean }) {
    return <TextField className="field" value={value} onChange={onChange} isDisabled={isDisabled}>
        <Label>{label}</Label>
        <Input inputMode="numeric" pattern="[0-9]*" maxLength={4} />
    </TextField>;
}

function App() {
    const [state, setState] = useState(initial);
    const [tab, setTab] = useState<Tab>(savedTab);
    const [production, setProduction] = useState(false);
    const [movies, setMovies] = useState("50");
    const [shows, setShows] = useState("0");
    const [preset, setPreset] = useState("standard");
    const [playlists, setPlaylists] = useState(false);
    const [starterOnly, setStarterOnly] = useState(false);
    const [packMisses, setPackMisses] = useState(false);
    const [savedTitles, setSavedTitles] = useState("recheck");
    const [auto, setAuto] = useState(false);
    const [addCached, setAddCached] = useState(false);
    const [queueUncached, setQueueUncached] = useState(false);
    const log = useRef<HTMLTextAreaElement>(null);

    useEffect(() => {
        function receive(event: Event) { setState((event as CustomEvent<Snapshot>).detail); }
        window.addEventListener("novi-state", receive);
        send({ type: "ready" });
        return () => window.removeEventListener("novi-state", receive);
    }, []);
    useEffect(() => { document.documentElement.dataset.theme = state.dark ? "dark" : "light"; }, [state.dark]);
    useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [state.log]);

    const hasLast = production ? state.productionLast : state.devLast;
    const canRun = Boolean(state.config) && !state.busy;
    const run = (action: "start" | "resume" | "publish") => send({
        type: "run", action, production, movies, shows, preset, playlists, auto, starter_only: starterOnly, pack_misses: packMisses && !starterOnly, saved_titles: savedTitles,
        add_cached: addCached, queue_uncached: queueUncached,
    });
    const themeLabel = state.dark ? "Switch to light mode" : "Switch to dark mode";
    const review = (decision?: "keep" | "promote", id?: number) => send({ type: "review", production, decision, id });
    const target = production ? "production" : "dev";
    const reviews = state.reviews?.target === target ? state.reviews.items : null;
    const connect = useCallback(() => send({ type: "saved-versions", production }), [production]);
    const choose = (next: Tab) => {
        setTab(next);
        try { localStorage.setItem(tabKey, next); } catch { /* The tab choice is only a convenience. */ }
    };

    return <main className="workspace">
        <header className="page-heading">
            <div><h1>Novi Curation</h1><p>Scan releases, publish picks, and save exact versions to Novi.</p></div>
            <Button variant="tertiary" className="icon-button" aria-label={themeLabel}
                onPress={() => send({ type: "theme", dark: !state.dark })}>
                {state.dark ? <Sun size={19} aria-hidden="true" /> : <Moon01 size={19} aria-hidden="true" />}
            </Button>
        </header>

        <section className="panel" aria-label="Connection">
            <div className="panel-body connection">
                <div className="field"><span>Configuration</span>
                    <span className="path" title={state.config ?? undefined}>{state.config ?? "Choose your Novi .env.local file."}</span>
                </div>
                <Button isDisabled={state.busy} onPress={() => send({ type: "choose-config" })}>
                    <Folder size={17} aria-hidden="true" /> Choose file
                </Button>
                <Select label="Novi target" value={target} disabled={state.busy} onChange={event => setProduction(event.target.value === "production")}>
                    <option value="dev">Dev / preview</option><option value="production">Production</option>
                </Select>
            </div>
        </section>

        <div className="tabs" role="group" aria-label="Sections">
            <button type="button" aria-pressed={tab === "scan"} onClick={() => choose("scan")}>Scan and publish</button>
            <button type="button" aria-pressed={tab === "saved"} onClick={() => choose("saved")}>Saved versions</button>
        </div>

        <div className="tab-panel" hidden={tab !== "saved"}>
            <SavedVersionsPanel active={tab === "saved" && Boolean(state.config)} target={target} service={state.savedVersions} connect={connect} />
        </div>

        <div className="tab-panel" hidden={tab !== "scan"}>
            <section className="panel" aria-labelledby="scan-heading">
                <div className="panel-body">
                    <h2 id="scan-heading">Scan setup</h2>
                    <div className="scan-fields">
                        <Count label="Movies" value={movies} onChange={setMovies} isDisabled={state.busy} />
                        <Count label="TV shows" value={shows} onChange={setShows} isDisabled={state.busy} />
                        <Select label="Size preset" value={preset} disabled={state.busy} onChange={event => setPreset(event.target.value)}>
                            <option value="standard">Standard</option><option value="compact">Compact</option><option value="cinema">Cinema</option>
                        </Select>
                        <Select label="Titles already saved" value={savedTitles} disabled={state.busy} onChange={event => setSavedTitles(event.target.value)}>
                            <option value="skip">Skip (new only)</option><option value="recheck">Recheck after 60 days</option><option value="all">Recheck everything</option>
                        </Select>
                    </div>
                    <p className="field-hint">Counts apply to titles that need a search. Enter 0 to skip either category. Every option finds missing TV episodes. Skip (new only) never looks for better links or packs.</p>
                    <div className="options">
                        <Checkbox isSelected={playlists} onChange={setPlaylists} isDisabled={state.busy}>Include playlist titles</Checkbox>
                        <Checkbox isSelected={starterOnly} onChange={setStarterOnly} isDisabled={state.busy || Number(shows) === 0}>Prepare TV starters only (S1E1)</Checkbox>
                        <Checkbox isSelected={packMisses && !starterOnly} onChange={setPackMisses} isDisabled={state.busy || Number(shows) === 0 || starterOnly}>Retry hosted pack misses first</Checkbox>
                        <Checkbox isSelected={auto} onChange={setAuto} isDisabled={state.busy}>Publish automatically after scan</Checkbox>
                        <Checkbox isSelected={addCached} onChange={setAddCached} isDisabled={state.busy}>Add cached picks to TorBox</Checkbox>
                        <Checkbox isSelected={queueUncached} onChange={setQueueUncached} isDisabled={state.busy}>Queue uncached picks (50/hour)</Checkbox>
                    </div>
                    <p className="field-hint">Hosted pack misses are seasons where Novi's background pack search found nothing; they are searched from this computer before other shows. TorBox options apply when publishing.</p>
                </div>
                <div className="actions">
                    <Button variant="primary" onPress={() => run("start")} isDisabled={!canRun}>Start new scan</Button>
                    <Button onPress={() => run("resume")} isDisabled={!canRun || !hasLast}>Resume / retry last</Button>
                    <Button onPress={() => run("publish")} isDisabled={!canRun || !hasLast}>Publish last scan</Button>
                    <Button variant="tertiary" className="stop" onPress={() => send({ type: "stop" })} isDisabled={!state.busy || state.status === "Stopping…"}>Stop</Button>
                </div>
            </section>

            <section className="panel pack-review" aria-labelledby="review-heading">
                <div className="activity-heading"><h2 id="review-heading">Pack review</h2>
                    <Button isDisabled={!canRun || !hasLast} onPress={() => review()}>Review last scan</Button>
                </div>
                {reviews?.length === 0 && <p className="review-empty">No overlapping manual packs await review.</p>}
                {reviews && reviews.length > 0 && <ul className="review-list">
                    {reviews.map(item => <li key={item.id}>
                        <strong>{item.title}</strong>
                        <dl>
                            <div><dt>Current default · {item.current} mapped</dt><dd>{item.currentPack}{item.currentSeasons && <small>{item.currentSeasons}</small>}{item.currentExample && <small>{item.currentExample}</small>}</dd></div>
                            <div><dt>Candidate · {item.total} verified cached · {item.gaps} new · {item.missing} missing</dt><dd>{item.pack}{item.seasons && <small>{item.seasons}</small>}{item.example && <small>{item.example}</small>}</dd></div>
                        </dl>
                        <div className="review-actions">
                            <Button isDisabled={!canRun} onPress={() => review("keep", item.id)}>Keep current default</Button>
                            <Button isDisabled={!canRun} onPress={() => review("promote", item.id)}>Promote verified pack</Button>
                        </div>
                    </li>)}
                </ul>}
            </section>

            <section className="panel activity" aria-labelledby="activity-heading">
                <div className="activity-heading">
                    <div className="activity-label"><h2 id="activity-heading">Activity</h2>
                        <span className="activity-current" aria-live="polite" title={state.currentScan ?? undefined}>{state.currentScan}</span>
                    </div>
                    <span className="status" role="status">{state.busy && <span className="status-dot" aria-hidden="true" />}{state.status}</span>
                </div>
                <textarea ref={log} aria-label="Scan output" readOnly value={state.log.join("\n")} placeholder="Scan and publish progress will appear here." />
            </section>
        </div>
    </main>;
}

createRoot(document.getElementById("root")!).render(<App />);
