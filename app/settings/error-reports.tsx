"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSettingsPane } from "./settings-workspace";
import styles from "./error-reports.module.css";
import settings from "./settings.module.css";
import logs from "./diagnostics-logs.module.css";

type Summary = { code: string; category: string; severity: "warning" | "error"; occurrences: number; subjects: number; reporters: number; firstSeenAt: string; lastSeenAt: string; message: string; days: Record<string, number> };
type Report = { id: string; severity: "warning" | "error"; source: "server" | "web" | "tv"; category: string; code: string; message: string; subject: string | null; userId: string | null; deviceId: string | null; requestId: string | null; detail: Record<string, unknown> | null; occurrences: number; firstSeenAt: string; lastSeenAt: string };

/** The last `count` calendar days (UTC), oldest first, as YYYY-MM-DD. */
export function recentDays(count: number, now = Date.now()) {
  return Array.from({ length: count }, (_, index) => new Date(now - (count - 1 - index) * 86_400_000).toISOString().slice(0, 10));
}

/**
 * Errors grouped by code (issue #18): how often each failure happened, on how many
 * titles and devices, and a bar per day to spot patterns. Select a code for its reports.
 */
export function ErrorReports() {
  const active = useSettingsPane() === "diagnostics";
  const [days, setDays] = useState(14);
  const [code, setCode] = useState<string | null>(null);
  const [summary, setSummary] = useState<Summary[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [problem, setProblem] = useState("");
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    setStatus("loading");
    try {
      const query = new URLSearchParams({ days: String(days), limit: "100", ...(code ? { code } : {}) });
      const response = await fetch(`/api/v1/admin/errors?${query}`, { cache: "no-store", signal: controller.signal });
      const payload = await response.json().catch(() => null) as { summary?: Summary[]; reports?: Report[]; detail?: string } | null;
      if (!response.ok || !payload || !Array.isArray(payload.summary) || !Array.isArray(payload.reports)) throw new Error(payload?.detail || "Errors could not load.");
      setSummary(payload.summary); setReports(payload.reports); setProblem(""); setStatus("ready");
    } catch (error) {
      if (controller.signal.aborted) return;
      setProblem(error instanceof Error ? error.message : "Errors could not load."); setStatus("error");
    }
  }, [days, code]);
  useEffect(() => {
    if (!active) return;
    // Load after this render, not inside it.
    const timer = setTimeout(() => void load(), 0);
    return () => { clearTimeout(timer); request.current?.abort(); };
  }, [active, load]);

  const columns = recentDays(Math.min(days, 30));
  const busiest = Math.max(1, ...summary.flatMap(group => columns.map(day => group.days[day] ?? 0)));
  const total = summary.reduce((sum, group) => sum + group.occurrences, 0);
  return <section className={settings.section} id="errors">
    <div className={settings.heading}><div><h2>Errors</h2></div><span>Failures from the server, the web app and TV apps, grouped by type. Repeats within an hour count once per title and device. Kept 90 days.</span></div>
    <div className={logs.toolbar}>
      <div><strong>{status === "ready" ? `${total.toLocaleString()} ${total === 1 ? "occurrence" : "occurrences"} in ${summary.length} ${summary.length === 1 ? "type" : "types"}` : status === "loading" ? "Loading errors…" : "Errors"}</strong><span>{code ? `Showing reports for ${code}` : "Select an error type to see its reports"}</span></div>
      <label className={styles.period}>Period<select value={days} onChange={event => setDays(Number(event.target.value))}>{[1, 7, 14, 30, 90].map(value => <option key={value} value={value}>{value === 1 ? "Last day" : `Last ${value} days`}</option>)}</select></label>
      {code ? <button type="button" onClick={() => setCode(null)}>Show all types</button> : null}
      <button type="button" disabled={status === "loading"} onClick={() => void load()}>{status === "loading" ? "Refreshing…" : "Refresh"}</button>
    </div>
    {status === "error" ? <p className={logs.error} role="alert">{problem}</p> : null}
    {summary.length ? <div className={styles.groups} role="group" aria-label="Error types">
      {summary.map(group => <button type="button" key={`${group.category}:${group.code}`} className={styles.group} aria-pressed={code === group.code} onClick={() => setCode(code === group.code ? null : group.code)}>
        <span className={logs.level} data-level={group.severity}>{group.severity}</span>
        <span className={styles.code}><b>{group.code}</b><small>{group.message}</small></span>
        <span className={styles.counts}><b>{group.occurrences.toLocaleString()}</b><small>{[group.subjects ? `${group.subjects} ${group.subjects === 1 ? "item" : "items"}` : null, group.reporters ? `${group.reporters} ${group.reporters === 1 ? "device or user" : "devices or users"}` : null].filter(Boolean).join(" · ") || group.category}</small></span>
        <span className={styles.bars} aria-label={`Per day: ${columns.map(day => `${day} ${group.days[day] ?? 0}`).join(", ")}`}>{columns.map(day => <i key={day} title={`${day}: ${group.days[day] ?? 0}`} style={{ height: `${Math.max(group.days[day] ? 12 : 0, Math.round((group.days[day] ?? 0) / busiest * 100))}%` }} />)}</span>
        <time dateTime={group.lastSeenAt}>{new Date(group.lastSeenAt).toLocaleString()}</time>
      </button>)}
    </div> : status === "ready" ? <p className={logs.empty}>No errors in this period.</p> : null}
    {code && reports.length ? <>
      <p className={logs.count} role="status">{reports.length} recent {reports.length === 1 ? "report" : "reports"} for {code} · newest first</p>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard users need to scroll this bounded viewport. */}
      <div className={logs.logViewport} tabIndex={0} role="region" aria-label={`Reports for ${code}`}>
        {reports.map(report => <details className={logs.entry} key={report.id}><summary><time dateTime={report.lastSeenAt}>{new Date(report.lastSeenAt).toLocaleString()}</time><span className={logs.level} data-level={report.severity}>{report.occurrences > 1 ? `×${report.occurrences}` : report.severity}</span><span>{report.source}</span><span className={logs.message}><b>{report.subject || report.category}</b> {report.message}</span></summary><pre>{JSON.stringify(report, null, 2)}</pre></details>)}
      </div>
    </> : null}
  </section>;
}
