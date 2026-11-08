import { useEffect, useRef, useState, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { Button as AriaButton, Checkbox as AriaCheckbox, Input, Label, TextField } from "react-aria-components";
import { Check, ChevronDown, Folder, Moon01, Sun } from "@untitledui/icons";

interface Snapshot {
    config: string | null;
    dark: boolean;
    status: string;
    busy: boolean;
    log: string[];
    devLast: boolean;
    productionLast: boolean;
}

const initial: Snapshot = { config: null, dark: true, status: "Ready", busy: false, log: [], devLast: false, productionLast: false };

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
    const [production, setProduction] = useState(false);
    const [movies, setMovies] = useState("50");
    const [shows, setShows] = useState("0");
    const [preset, setPreset] = useState("standard");
    const [playlists, setPlaylists] = useState(false);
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
        type: "run", action, production, movies, shows, preset, playlists, auto,
        add_cached: addCached, queue_uncached: queueUncached,
    });
    const themeLabel = state.dark ? "Switch to light mode" : "Switch to dark mode";

    return <main className="workspace">
        <header className="page-heading">
            <div><h1>Novi Curation</h1><p>Scan movie and TV releases and publish picks to Novi.</p></div>
            <Button variant="tertiary" className="icon-button" aria-label={themeLabel}
                onPress={() => send({ type: "theme", dark: !state.dark })}>
                {state.dark ? <Sun size={19} aria-hidden="true" /> : <Moon01 size={19} aria-hidden="true" />}
            </Button>
        </header>

        <section className="panel" aria-labelledby="scan-heading">
            <div className="panel-body">
                <h2 id="scan-heading">Scan setup</h2>
                <div className="configuration">
                    <div className="field"><span>Configuration</span>
                        <span className="path" title={state.config ?? undefined}>{state.config ?? "Choose your Novi .env.local file."}</span>
                    </div>
                    <Button isDisabled={state.busy} onPress={() => send({ type: "choose-config" })}>
                        <Folder size={17} aria-hidden="true" /> Choose file
                    </Button>
                </div>
                <div className="scan-fields">
                    <Select label="Publish target" value={production ? "production" : "dev"} disabled={state.busy} onChange={event => setProduction(event.target.value === "production")}>
                        <option value="dev">Dev / preview</option><option value="production">Production</option>
                    </Select>
                    <Count label="Movies" value={movies} onChange={setMovies} isDisabled={state.busy} />
                    <Count label="TV shows" value={shows} onChange={setShows} isDisabled={state.busy} />
                    <Select label="Size preset" value={preset} disabled={state.busy} onChange={event => setPreset(event.target.value)}>
                        <option value="standard">Standard</option><option value="compact">Compact</option><option value="cinema">Cinema</option>
                    </Select>
                </div>
                <p className="field-hint">Enter 0 to skip movies or TV shows.</p>
                <div className="options">
                    <Checkbox isSelected={playlists} onChange={setPlaylists} isDisabled={state.busy}>Include playlist titles</Checkbox>
                    <Checkbox isSelected={auto} onChange={setAuto} isDisabled={state.busy}>Publish automatically after scan</Checkbox>
                    <Checkbox isSelected={addCached} onChange={setAddCached} isDisabled={state.busy}>Add cached picks to TorBox</Checkbox>
                    <Checkbox isSelected={queueUncached} onChange={setQueueUncached} isDisabled={state.busy}>Queue uncached picks (50/hour)</Checkbox>
                </div>
                <p className="field-hint">TorBox options apply when publishing.</p>
            </div>
            <div className="actions">
                <Button variant="primary" onPress={() => run("start")} isDisabled={!canRun}>Start new scan</Button>
                <Button onPress={() => run("resume")} isDisabled={!canRun || !hasLast}>Resume / retry last</Button>
                <Button onPress={() => run("publish")} isDisabled={!canRun || !hasLast}>Publish last scan</Button>
                <Button variant="tertiary" className="stop" onPress={() => send({ type: "stop" })} isDisabled={!state.busy || state.status === "Stopping…"}>Stop</Button>
            </div>
        </section>

        <section className="panel activity" aria-labelledby="activity-heading">
            <div className="activity-heading"><h2 id="activity-heading">Activity</h2>
                <span className="status" role="status">{state.busy && <span className="status-dot" aria-hidden="true" />}{state.status}</span>
            </div>
            <textarea ref={log} aria-label="Scan output" readOnly value={state.log.join("\n")} placeholder="Scan and publish progress will appear here." />
        </section>
    </main>;
}

createRoot(document.getElementById("root")!).render(<App />);
