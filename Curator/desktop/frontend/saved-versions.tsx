import { useEffect } from "react";
import { SavedTitles } from "../../../app/settings/saved-titles";

export interface ServiceSnapshot {
    target: "dev" | "production" | null;
    state: "idle" | "starting" | "ready" | "failed";
    message: string | null;
}

const targetNames = { dev: "Dev / preview", production: "Production" } as const;

/**
 * Novi's Saved versions page, served by the local service so indexer
 * searches leave from this computer rather than the hosted Worker.
 */
export function SavedVersionsPanel({ active, target, service, connect }: {
    active: boolean; target: "dev" | "production"; service: ServiceSnapshot; connect: () => void;
}) {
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
            <p className="field-hint">The same page as in Novi, for {targetNames[target]}. Searches run from this computer, so the hosted search limits do not apply.</p>
            {failed && <div className="service-error" role="alert">
                <p>{service.message ?? "The Saved versions service stopped."}</p>
                <button type="button" className="button" onClick={connect}>Retry</button>
            </div>}
            {ready && <div className="novi-saved" key={target}>
                <SavedTitles active={active} local />
            </div>}
        </div>
    </section>;
}
