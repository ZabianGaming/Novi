"use client";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import settings from "./settings.module.css";
import styles from "./maintenance-settings.module.css";
import { createVisiblePoller } from "../visible-poller";
import { useModalDialog } from "../use-modal-dialog";
import { useSettingsPane } from "./settings-workspace";
import { frequency, nextScheduledRun, resultSummary, statusView, systemStatus, windowLabel, type MaintenanceOverview, type MaintenanceRunView, type MaintenanceTaskView, type Tone } from "./maintenance-model";

const when = (value: string | null, empty = "—") => value ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : empty;
const day = (value: string) => new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" });

const icons = {
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  checkCircle: <><circle cx="12" cy="12" r="9.5" /><path d="m8 12.3 2.8 2.8L16 9.5" /></>,
  alert: <><circle cx="12" cy="12" r="9.5" /><path d="M12 7.5v5.5M12 16.5v.01" /></>,
  clock: <><circle cx="12" cy="12" r="9.5" /><path d="M12 6.5V12l3.5 2" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 2.5v5M16 2.5v5" /></>,
  calendarDays: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 2.5v5M16 2.5v5M8 14v.01M12 14v.01M16 14v.01M8 17.5v.01M12 17.5v.01M16 17.5v.01" /></>,
  history: <><path d="M3 12a9 9 0 1 0 2.8-6.5L3 8M3 3v5h5" /><path d="M12 7.5V12l3 2" /></>,
  chevron: <path d="m6 9 6 6 6-6" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  database: <><ellipse cx="12" cy="5.5" rx="8" ry="3" /><path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></>,
  document: <><path d="M5 3h11l3 3v15H5z" /><path d="M8.5 9h7M8.5 13h7M8.5 17h7" /></>,
  cloud: <path d="M7 19a5 5 0 0 1-.6-9.96A6 6 0 0 1 18 10.5 4.3 4.3 0 0 1 17.5 19z" />,
  layers: <><path d="m12 3 9 4.5-9 4.5-9-4.5z" /><path d="m3 12 9 4.5 9-4.5M3 16.5 12 21l9-4.5" /></>,
  trash: <path d="M4 6.5h16M9 6.5V3.5h6v3M6 6.5l1 14h10l1-14M10 10.5v6M14 10.5v6" />,
  link: <path d="M10 14a4.5 4.5 0 0 0 6.4 0l3.2-3.2a4.5 4.5 0 0 0-6.4-6.4L12 5.6M14 10a4.5 4.5 0 0 0-6.4 0l-3.2 3.2a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2" />,
} satisfies Record<string, ReactNode>;
type IconName = keyof typeof icons;
const taskIcons: Record<string, IconName> = {
  "my-content.cleanup": "database", "automatic-picks.retire-superseded": "document", "saved-sources.remove-orphaned": "cloud",
  "packs.catch-up": "layers", "torbox.remove-unused": "trash", "links.lists": "link",
};
function Icon({ name }: { name: IconName }) { return <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden="true">{icons[name]}</svg>; }

const toneIcons: Record<Tone, IconName> = { good: "check", bad: "alert", active: "clock", neutral: "clock" };
function StatusPill({ status }: { status: string }) {
  const { label, tone } = statusView(status);
  return <span className={styles.pill} data-tone={tone}><Icon name={toneIcons[tone]} />{label}</span>;
}

function TaskRow({ task, disabled, busy, onRun }: { task: MaintenanceTaskView; disabled: boolean; busy: boolean; onRun: () => void }) {
  const [open, setOpen] = useState(false), [diagnostics, setDiagnostics] = useState(false);
  const id = useId();
  const running = busy || task.running, status = running ? "running" : task.status, note = statusView(status).note;
  const result = resultSummary(task.key, task.lastResult);
  return <li className={styles.task} data-open={open || undefined}>
    <div className={styles.row}>
      <Icon name={taskIcons[task.key] ?? "clock"} />
      {/* This button's ::after covers the row, so clicking anywhere except Run now toggles it. */}
      <button type="button" className={styles.toggle} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{task.name}</button>
      <div className={styles.status}><StatusPill status={status} /></div>
      <div className={styles.facts}>
        <span><b>Frequency</b>{frequency(task.intervalDays)}</span>
        <span><b>Last run</b>{when(task.lastFinishedAt)}</span>
        <span><b>Next run</b>{task.runRequested ? "Now" : when(task.nextRunAt)}</span>
      </div>
      <button type="button" className={styles.run} disabled={disabled} aria-label={`Run now: ${task.name}`} onClick={onRun}>{running ? "Running…" : "Run now"}</button>
      <span className={styles.chevron}><Icon name="chevron" /></span>
    </div>
    <div className={styles.detail} id={id} hidden={!open}>
      <p>{task.description}</p>
      <div className={styles.strip}>
        <span>{result ?? note ?? "No result recorded"}</span>
        {result && note ? <span>{note}</span> : null}
        <span>Last execution: {when(task.lastFinishedAt, "Never")}</span>
        <button type="button" aria-expanded={diagnostics} aria-controls={`${id}-diagnostics`} onClick={() => setDiagnostics(!diagnostics)}>{diagnostics ? "Hide diagnostics" : "View diagnostics"}</button>
      </div>
      {task.lastError ? <p className={styles.error}><strong>Last error:</strong> {task.lastError}</p> : null}
      <div className={styles.diagnostics} id={`${id}-diagnostics`} hidden={!diagnostics}>
        <p><strong>Conditions:</strong> {task.conditions}</p>
        <dl>
          <div><dt>Last started</dt><dd>{when(task.lastStartedAt, "Never")}</dd></div>
          <div><dt>Last success</dt><dd>{when(task.lastSuccessAt, "Never")}</dd></div>
          <div><dt>Batch limit</dt><dd>{task.batchLimit} rows per table</dd></div>
          <div><dt>Consecutive failures</dt><dd>{task.consecutiveFailures}</dd></div>
          {task.pending ? <div><dt>Next batch</dt><dd>Pending</dd></div> : null}
        </dl>
        {task.lastResult ? <pre>{JSON.stringify(task.lastResult, null, 2)}</pre> : null}
      </div>
    </div>
  </li>;
}

function RunHistory({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), titleId = useId();
  const [runs, setRuns] = useState<MaintenanceRunView[] | null>(null), [error, setError] = useState("");
  useModalDialog(dialog, open);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/v1/admin/maintenance/history", { cache: "no-store", signal: controller.signal });
        const value = await response.json().catch(() => null) as { runs?: MaintenanceRunView[]; detail?: string } | null;
        if (controller.signal.aborted) return;
        if (response.ok && value?.runs) { setRuns(value.runs); setError(""); }
        else setError(value?.detail ?? "Run history could not be loaded.");
      } catch { if (!controller.signal.aborted) setError("Run history could not be loaded."); }
    })();
    return () => controller.abort();
  }, [open]);
  // Escape is native; this only dismisses clicks on the backdrop, since the body fills the dialog.
  // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId} onClose={onClose} onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
    <div className={styles.dialogBody}>
      <div className={styles.dialogHeading}><h3 id={titleId}>Run history</h3><button type="button" aria-label="Close run history" onClick={() => dialog.current?.close()}><Icon name="close" /></button></div>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {runs?.length ? <ul className={styles.runs}>{runs.map(run => <li key={`${run.taskKey} ${run.finishedAt}`}>
        <div><strong>{run.name}</strong><p>{run.error ?? resultSummary(run.taskKey, run.result) ?? "No result recorded"}</p></div>
        <time dateTime={run.finishedAt}>{when(run.finishedAt)}</time>
        <StatusPill status={run.status} />
      </li>)}</ul> : error ? null : <p className={styles.empty}>{runs ? "No finished runs have been recorded yet." : "Loading run history…"}</p>}
    </div>
  </dialog>;
}

/** Settings > Scheduled maintenance: overall status, then one expandable row per task. */
export function MaintenanceSettings() {
  const pane = useSettingsPane();
  const [overview, setOverview] = useState<MaintenanceOverview | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [history, setHistory] = useState(false);
  const poller = useRef<ReturnType<typeof createVisiblePoller> | null>(null);
  const load = useCallback(async (signal: AbortSignal): Promise<number | null> => {
    if (pane !== "maintenance") return null;
    try {
      const response = await fetch("/api/v1/admin/maintenance", { cache: "no-store", signal });
      if (!response.ok) throw new Error("Unavailable");
      const value = await response.json() as MaintenanceOverview;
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
      const value = await response.json().catch(() => null) as (MaintenanceOverview & { outcome?: { status?: string; error?: string } }) & { detail?: string } | null;
      if (response.ok && value) {
        setOverview(value);
        const status = value.outcome?.status;
        setMessage(status === "failed" ? `${task.name} failed: ${value.outcome?.error ?? "see diagnostics."}` : status === "partial" ? `${task.name} processed a batch and will continue shortly.` : status === "skipped" ? `${task.name} was skipped; see its last result.` : `${task.name} finished.`);
      } else setMessage(value?.detail ?? `${task.name} could not be run.`);
    } catch { setMessage(`${task.name} could not be run.`); }
    finally { setBusy(null); poller.current?.refresh(); }
  }
  const health = overview ? systemStatus(overview) : null;
  const next = overview ? nextScheduledRun(overview.tasks) : null;
  return <section className={settings.section} id="maintenance">
    <header className={styles.header}><h2>Scheduled maintenance</h2><button type="button" className={styles.historyButton} aria-haspopup="dialog" onClick={() => setHistory(true)}><Icon name="history" />Run history</button></header>
    {overview && !overview.enabled ? <p className={styles.notice} role="note">{overview.reason}</p> : null}
    {overview?.enabled && overview.storage !== "ready" ? <p className={styles.notice} role="alert">{overview.storageMessage}</p> : null}
    {overview && health ? <div className={styles.board}>
      <dl className={styles.summary}>
        <div data-tone={health.tone}><Icon name={health.tone === "good" ? "checkCircle" : health.tone === "bad" ? "alert" : "clock"} /><dt>System status</dt><dd>{health.label}</dd></div>
        <div><Icon name="calendar" /><dt>Maintenance window</dt><dd>{windowLabel(overview.window)}</dd></div>
        <div><Icon name="calendarDays" /><dt>Next scheduled run</dt><dd>{next === "now" ? "Now" : next ? day(next) : "—"}</dd></div>
      </dl>
      <div className={styles.table}>
        <div className={styles.columns} aria-hidden="true"><span /><span>Task</span><span>Status</span><span>Frequency</span><span>Last run</span><span>Next run</span><span>Actions</span><span /></div>
        <ul>{overview.tasks.map(task => <TaskRow key={task.key} task={task} busy={busy === task.key} disabled={!overview.enabled || overview.storage !== "ready" || task.running || busy !== null} onRun={() => void runNow(task)} />)}</ul>
      </div>
    </div> : message ? null : <p className={styles.empty}>Loading maintenance…</p>}
    {message ? <p className={styles.message} role="status">{message}</p> : null}
    <RunHistory open={history} onClose={() => setHistory(false)} />
  </section>;
}
