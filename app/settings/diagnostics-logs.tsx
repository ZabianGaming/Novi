"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSettingsPane } from "./settings-workspace";
import { buildDiagnosticEntries, filterDiagnosticEntries, type DiagnosticActivity, type DiagnosticSession, type DiagnosticTranscode } from "./diagnostics-model";
import styles from "./diagnostics-logs.module.css";
import settings from "./settings.module.css";

type Metric = { name: string; value: number; durable: boolean };
const feeds = [
  ["Activity", "/api/v1/admin/activity?limit=200", "records"],
  ["Sessions", "/api/v1/admin/playback/sessions", "sessions"],
  ["Transcodes", "/api/v1/admin/playback/transcodes", "transcodes"],
  ["Metrics", "/api/v1/admin/system/metrics", "metrics"],
] as const;

export function DiagnosticsLogs() {
  const active = useSettingsPane() === "diagnostics";
  const [live, setLive] = useState(true);
  const [query, setQuery] = useState("");
  const [severity, setSeverity] = useState("all");
  const [source, setSource] = useState("all");
  const [activity, setActivity] = useState<DiagnosticActivity[]>([]);
  const [sessions, setSessions] = useState<DiagnosticSession[]>([]);
  const [transcodes, setTranscodes] = useState<DiagnosticTranscode[]>([]);
  const [metrics, setMetrics] = useState<Metric[]>([]);
  const [error, setError] = useState("");
  const [updated, setUpdated] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const inFlight = useRef(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    if (inFlight.current) return;
    inFlight.current = true; setLoading(true);
    try {
      const results = await Promise.allSettled(feeds.map(async ([, path, key]) => {
        const response = await fetch(path, { cache: "no-store", signal });
        if (!response.ok) throw new Error("Unavailable");
        const payload = await response.json() as Record<string, unknown>;
        if (!Array.isArray(payload[key])) throw new Error("Invalid response");
        return payload[key];
      }));
      if (signal?.aborted) return;
      const failures: string[] = [];
      results.forEach((result, index) => {
        if (result.status === "rejected") { failures.push(feeds[index][0]); return; }
        switch (index) {
          case 0: setActivity(result.value as DiagnosticActivity[]); break;
          case 1: setSessions(result.value as DiagnosticSession[]); break;
          case 2: setTranscodes(result.value as DiagnosticTranscode[]); break;
          case 3: setMetrics(result.value as Metric[]); break;
        }
      });
      setError(failures.length ? `Could not refresh ${failures.join(", ").toLowerCase()}. Previous results are retained; use Refresh to retry.` : "");
      if (failures.length < feeds.length) setUpdated(new Date().toISOString());
    } finally { inFlight.current = false; setLoading(false); }
  }, []);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const frame = live ? requestAnimationFrame(() => void load(controller.signal)) : undefined;
    const timer = live ? setInterval(() => { if (!document.hidden) void load(controller.signal); }, 15_000) : undefined;
    return () => { if (frame !== undefined) cancelAnimationFrame(frame); clearInterval(timer); controller.abort(); };
  }, [active, live, load]);
  const entries = buildDiagnosticEntries(activity, sessions, transcodes);
  const filtered = filterDiagnosticEntries(entries, { query, severity, source });
  return <section className={settings.section} id="diagnostics">
    <div className={settings.heading}><div><p>Diagnostics</p><h2>Logs</h2></div><span>Activity events and the latest session and transcode states. Auto-refreshes every 15 seconds while this tab is open.</span></div>
    <div className={styles.toolbar}><div><strong>{live ? "Live updates" : "Updates paused"}</strong><span>{updated ? `Last refreshed ${new Date(updated).toLocaleTimeString()}` : "No results loaded yet"}</span></div><button type="button" onClick={() => setLive(!live)} aria-pressed={!live}>{live ? "Pause updates" : "Resume updates"}</button><button type="button" disabled={loading} onClick={() => void load()}>{loading ? "Refreshing…" : "Refresh"}</button></div>
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
    {metrics.length ? <dl className={styles.metrics}>{metrics.map(metric => <div key={metric.name}><dt title={metric.durable ? "Database value" : "Current process value"}>{metric.name.replaceAll("_", " ")}</dt><dd>{metric.value.toLocaleString()}</dd></div>)}</dl> : null}
    <div className={styles.filters}><label>Search logs<input type="search" placeholder="Search messages, categories or IDs…" value={query} onChange={event => setQuery(event.target.value)} /></label><label>Source<select value={source} onChange={event => setSource(event.target.value)}><option value="all">All sources</option><option value="activity">Activity</option><option value="session">Sessions</option><option value="transcode">Transcodes</option></select></label><label>Severity<select value={severity} onChange={event => setSeverity(event.target.value)}><option value="all">All severities</option>{["debug", "info", "warning", "error"].map(level => <option key={level} value={level}>{level}</option>)}</select></label></div>
    <p className={styles.count} role="status" title="Latest 200 activity events, 200 sessions and 100 transcodes. Session and transcode records show their most recent state.">{filtered.length} of {entries.length} records · newest first</p>
    {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard users need to scroll this bounded viewport. */}
    <div className={styles.logViewport} tabIndex={0} role="region" aria-label="Diagnostic log records" aria-busy={loading}>
      <div className={styles.columns} aria-hidden="true"><span>Time</span><span>Severity</span><span>Source</span><span>Event / latest state</span></div>
      {filtered.map(entry => <details className={styles.entry} key={entry.id}><summary><time dateTime={entry.timestamp}>{new Date(entry.timestamp).toLocaleString()}</time><span className={styles.level} data-level={entry.severity}>{entry.severity}</span><span>{entry.source}</span><span className={styles.message}><b>{entry.category}</b> {entry.message}</span></summary><pre>{JSON.stringify(entry, null, 2)}</pre></details>)}
      {!filtered.length ? <p className={styles.empty}>{loading && !updated ? "Loading diagnostics…" : entries.length ? "No records match these filters." : error ? "Diagnostic records are currently unavailable." : "No diagnostic records have been recorded yet."}</p> : null}
    </div>
  </section>;
}
