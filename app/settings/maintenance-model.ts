/** Pure display rules for Settings > Scheduled maintenance. */
export interface MaintenanceTaskView {
  key: string; name: string; description: string; conditions: string; intervalDays: number; batchLimit: number;
  status: string; running: boolean; pending: boolean; runRequested: boolean;
  lastStartedAt: string | null; lastFinishedAt: string | null; lastSuccessAt: string | null; nextDueAt: string | null; nextRunAt: string | null;
  consecutiveFailures: number; lastResult: Record<string, unknown> | null; lastError: string | null;
}
export interface MaintenanceOverview {
  enabled: boolean; reason: string | null; storage: string; storageMessage: string | null;
  window: { timeZone: string; startHour: number; endHour: number }; tasks: MaintenanceTaskView[];
}
export interface MaintenanceRunView {
  taskKey: string; name: string; status: string; finishedAt: string; result: Record<string, unknown> | null; error: string | null;
}
export type Tone = "good" | "bad" | "active" | "neutral";
export interface StatusView { label: string; tone: Tone; note?: string }

const statuses: Record<string, StatusView> = {
  idle: { label: "Pending", tone: "neutral", note: "Not run yet" },
  running: { label: "Running", tone: "active" },
  partial: { label: "In progress", tone: "active", note: "Continues next run" },
  succeeded: { label: "Succeeded", tone: "good" },
  skipped: { label: "Skipped", tone: "neutral" },
  interrupted: { label: "Interrupted", tone: "bad", note: "Resumes next run" },
  failed: { label: "Failed", tone: "bad", note: "Retrying soon" },
};
export function statusView(status: string): StatusView { return statuses[status] ?? { label: status, tone: "neutral" }; }

export function frequency(days: number) { return days === 1 ? "Daily" : days === 7 ? "Weekly" : `Every ${days} days`; }

export function windowLabel({ startHour, endHour }: { startHour: number; endHour: number }) {
  const hour = (value: number) => value % 12 || 12, half = (value: number) => value % 24 < 12 ? "AM" : "PM";
  const start = half(startHour) === half(endHour) ? hour(startHour) : `${hour(startHour)} ${half(startHour)}`;
  return `${start}–${hour(endHour)} ${half(endHour)} ET`;
}

export function systemStatus(overview: MaintenanceOverview): StatusView {
  if (!overview.enabled) return { label: "Disabled", tone: "neutral" };
  if (overview.storage !== "ready") return { label: "Unavailable", tone: "bad" };
  return overview.tasks.some(task => statusView(task.status).tone === "bad") ? { label: "Needs attention", tone: "bad" } : { label: "Healthy", tone: "good" };
}

/** The earliest upcoming run of any task: an ISO time, "now" for a requested run, or null. */
export function nextScheduledRun(tasks: readonly MaintenanceTaskView[]) {
  if (tasks.some(task => task.runRequested)) return "now";
  return tasks.reduce<string | null>((next, task) => task.nextRunAt && (!next || Date.parse(task.nextRunAt) < Date.parse(next)) ? task.nextRunAt : next, null);
}

/** One line for a run's result, or null when it recorded nothing worth showing. */
export function resultSummary(taskKey: string, result: Record<string, unknown> | null) {
  if (!result) return null;
  if (typeof result.reason === "string") return result.reason;
  const has = (key: string) => typeof result[key] === "number";
  const count = (key: string, one: string, many = `${one}s`) => { const value = Number(result[key]) || 0; return `${value} ${value === 1 ? one : many}`; };
  if (has("retired")) return `${count("retired", "automatic pick")} retired · ${count("torrents", "unused torrent")}`;
  if (has("started")) return `${count("started", "background search", "background searches")} started`;
  if (has("expired")) return `${count("expired", "resume position")} cleared`;
  if (has("removed")) return taskKey === "torbox.remove-unused"
    ? `${count("removed", "TorBox download")} removed${has("kept") ? ` · ${result.kept} kept` : ""}`
    : `${count("removed", "orphaned saved source")} removed`;
  if (["durations", "progress", "names"].some(has))
    return `${count("durations", "runtime")}, ${count("progress", "watch position")} and ${count("names", "name")} removed${has("listed") ? ` · ${count("listed", "video")} listed` : ""}`;
  return null;
}
