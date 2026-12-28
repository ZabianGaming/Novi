"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./settings.module.css";
import { createVisiblePoller } from "../visible-poller";
import { useSettingsPane } from "./settings-workspace";

interface MaintenanceTaskView {
  key: string; name: string; description: string; conditions: string; intervalDays: number; batchLimit: number;
  status: string; running: boolean; pending: boolean; runRequested: boolean;
  lastStartedAt: string | null; lastFinishedAt: string | null; lastSuccessAt: string | null; nextDueAt: string | null; nextRunAt: string | null;
  consecutiveFailures: number; lastResult: Record<string, unknown> | null; lastError: string | null;
}
interface Overview {
  enabled: boolean; reason: string | null; storage: string; storageMessage: string | null;
  window: { timeZone: string; startHour: number; endHour: number }; tasks: MaintenanceTaskView[];
}

const statusLabels: Record<string, string> = { idle: "Not run yet", running: "Running", interrupted: "Interrupted; resumes next run", succeeded: "Succeeded", partial: "In progress; continues next run", skipped: "Skipped", failed: "Failed; retrying soon" };
const when = (value: string | null) => value ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "Never";
const hour = (value: number) => `${value % 12 || 12} ${value < 12 ? "AM" : "PM"}`;
function every(days: number) { return days === 1 ? "Daily" : days === 7 ? "Weekly" : `Every ${days} days`; }
function summary(result: Record<string, unknown> | null) {
  if (!result) return null;
  if (typeof result.reason === "string") return result.reason;
  if (typeof result.retired === "number") {
    const retired = result.retired, torrents = Number(result.torrents) || 0;
    return `Retired ${retired} automatic pick${retired === 1 ? "" : "s"} and ${torrents} unused torrent${torrents === 1 ? "" : "s"}.`;
  }
  if (typeof result.started === "number") return `Started ${result.started} background search${result.started === 1 ? "" : "es"}.`;
  if (typeof result.removed === "number") return `Removed ${result.removed} orphaned saved source${result.removed === 1 ? "" : "s"}.`;
  if (!["durations", "progress", "names"].some(key => typeof result[key] === "number")) return null;
  const [durations, progress, names] = ["durations", "progress", "names"].map(key => Number(result[key]) || 0);
  return `Removed ${durations} runtime${durations === 1 ? "" : "s"}, ${progress} watch position${progress === 1 ? "" : "s"} and ${names} name${names === 1 ? "" : "s"}${typeof result.listed === "number" ? ` · ${result.listed} videos listed` : ""}.`;
}

/** Settings > Scheduled maintenance: schedule, last result, next run and Run now per task. */
export function MaintenanceSettings() {
  const pane = useSettingsPane();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const poller = useRef<ReturnType<typeof createVisiblePoller> | null>(null);
  const load = useCallback(async (signal: AbortSignal): Promise<number | null> => {
    if (pane !== "maintenance") return null;
    try {
      const response = await fetch("/api/v1/admin/maintenance", { cache: "no-store", signal });
      if (!response.ok) throw new Error("Unavailable");
      const value = await response.json() as Overview;
      if (signal.aborted) return null;
      setOverview(value);
      return value.tasks.some(task => task.running || task.runRequested) ? 5_000 : 60_000;
    } catch (error) {
      if (!signal.aborted) setMessage("Maintenance status could not be loaded. Refresh to retry.");
      throw error;
    }
  }, [pane]);
  useEffect(() => {
    const updates = createVisiblePoller(load);
    poller.current = updates;
    return () => { updates.dispose(); if (poller.current === updates) poller.current = null; };
  }, [load]);
  async function runNow(task: MaintenanceTaskView) {
    setBusy(task.key); setMessage(`Running ${task.name}…`);
    try {
      const response = await fetch(`/api/v1/admin/maintenance/${encodeURIComponent(task.key)}/run`, { method: "POST" });
      const value = await response.json().catch(() => null) as (Overview & { outcome?: { status?: string; error?: string } }) & { detail?: string } | null;
      if (response.ok && value) {
        setOverview(value);
        const status = value.outcome?.status;
        setMessage(status === "failed" ? `${task.name} failed: ${value.outcome?.error ?? "see diagnostics."}` : status === "partial" ? `${task.name} processed a batch and will continue shortly.` : status === "skipped" ? `${task.name} was skipped; see its last result.` : `${task.name} finished.`);
      } else setMessage(value?.detail ?? `${task.name} could not be run.`);
    } catch { setMessage(`${task.name} could not be run.`); }
    finally { setBusy(null); poller.current?.refresh(); }
  }
  const hours = overview?.window;
  return <section className={styles.section} id="maintenance">
    <div className={styles.heading}><div><h2>Scheduled maintenance</h2></div><span>Deferred database housekeeping. Due tasks run between {hours ? `${hour(hours.startHour)} and ${hour(hours.endHour)}` : "3 AM and 6 AM"} Eastern time in small batches; missed runs catch up in the next window. Run now starts a task immediately.</span></div>
    {overview && !overview.enabled ? <p className={styles.maintenanceNotice} role="note">{overview.reason}</p> : null}
    {overview?.enabled && overview.storage !== "ready" ? <p className={styles.maintenanceNotice} role="alert">{overview.storageMessage}</p> : null}
    <div className={styles.opsList}>
      {overview ? overview.tasks.map(task => {
        const result = summary(task.lastResult);
        return <article key={task.key} className={styles.maintenanceTask}>
          <div>
            <strong>{task.name}</strong>
            <p>{task.description}</p>
            <dl className={styles.maintenanceFacts}>
              <div><dt>Schedule</dt><dd>{every(task.intervalDays)}</dd></div>
              <div><dt>Last result</dt><dd>{statusLabels[task.status] ?? task.status}{task.lastFinishedAt ? ` · ${when(task.lastFinishedAt)}` : ""}</dd></div>
              <div><dt>Last success</dt><dd>{when(task.lastSuccessAt)}</dd></div>
              <div><dt>Next run</dt><dd>{task.runRequested ? "Now" : task.nextRunAt ? when(task.nextRunAt) : "—"}</dd></div>
            </dl>
            {result ? <p>{result}</p> : null}
            <details className={styles.maintenanceDiagnostics}>
              <summary>Diagnostics</summary>
              <p><strong>Conditions:</strong> {task.conditions}</p>
              <p>Batch limit {task.batchLimit} rows per table · Last started {when(task.lastStartedAt)} · Consecutive failures {task.consecutiveFailures}{task.pending ? " · A batch is pending" : ""}</p>
              {task.lastError ? <p role="alert"><strong>Last error:</strong> {task.lastError}</p> : <p>No errors recorded.</p>}
              {task.lastResult ? <pre>{JSON.stringify(task.lastResult, null, 2)}</pre> : null}
            </details>
          </div>
          <button type="button" disabled={!overview.enabled || overview.storage !== "ready" || task.running || busy !== null} onClick={() => void runNow(task)}>{busy === task.key ? "Running…" : task.running ? "Running" : "Run now"}</button>
        </article>;
      }) : <p>Loading maintenance…</p>}
    </div>
    {message ? <p className={styles.message} role="status">{message}</p> : null}
  </section>;
}
