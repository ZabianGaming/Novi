import { useEffect, useState } from "react";
import { SavedMediaSettings } from "../../../app/settings/saved-media-settings";
import { AllSavedMediaSettings } from "../../../app/settings/all-saved-media";
import { AutomaticCuratedLinksSettings } from "../../../app/settings/automatic-picks-settings";
import { LinkCleanup } from "./link-cleanup";
import savedStyles from "../../../app/settings/saved-media.module.css";

export interface ServiceSnapshot {
    target: "dev" | "production" | null;
    state: "idle" | "starting" | "ready" | "failed";
    message: string | null;
}

type Section = "movie" | "series" | "manual" | "automatic" | "cleanup";
const sections: ReadonlyArray<readonly [Section, string]> = [["movie", "Movies"], ["series", "TV shows"], ["manual", "All manually saved"], ["automatic", "Automatic picks"], ["cleanup", "Clean up links"]];
const targetNames = { dev: "Dev / preview", production: "Production" } as const;

/**
 * Novi's Saved versions section, served by the local service so indexer
 * searches leave from this computer rather than the hosted Worker.
 */
export function SavedVersionsPanel({ active, target, service, connect }: {
    active: boolean; target: "dev" | "production"; service: ServiceSnapshot; connect: () => void;
}) {
    const [section, setSection] = useState<Section>("movie");
    const current = service.target === target;
    useEffect(() => { if (active && !current) connect(); }, [active, current, connect]);
    const ready = current && service.state === "ready";
    const failed = current && service.state === "failed";
    return <section className="panel saved-panel" aria-labelledby="saved-heading">
        <div className="panel-body">
            <div className="section-heading">
                <h2 id="saved-heading">Saved versions</h2>
                <span className={`connection-state ${ready ? "ready" : failed ? "failed" : ""}`} role="status">
                    {ready ? `Connected to ${targetNames[target]}` : failed ? "Not connected" : `Connecting to ${targetNames[target]}…`}
                </span>
            </div>
            <p className="field-hint">Choose exact movie and episode files and save them to {targetNames[target]}. Searches run from this computer, so the hosted search limits do not apply.</p>
            {failed && <div className="service-error" role="alert">
                <p>{service.message ?? "The Saved versions service stopped."}</p>
                <button type="button" className="button" onClick={connect}>Retry</button>
            </div>}
            {ready && <div className="novi-saved" key={target}>
                <div className={savedStyles.tabs} role="group" aria-label="Saved version sections">
                    {sections.map(([id, name]) => <button type="button" key={id} aria-pressed={section === id} onClick={() => setSection(id)}>{name}</button>)}
                </div>
                <div hidden={section !== "movie"}><SavedMediaSettings mediaType="movie" /></div>
                <div hidden={section !== "series"}><SavedMediaSettings mediaType="series" /></div>
                <div hidden={section !== "manual"}><AllSavedMediaSettings active={active && section === "manual"} /></div>
                <div hidden={section !== "automatic"}><AutomaticCuratedLinksSettings active={active && section === "automatic"} /></div>
                <div hidden={section !== "cleanup"}><LinkCleanup active={active && section === "cleanup"} /></div>
            </div>}
        </div>
    </section>;
}
