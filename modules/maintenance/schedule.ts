/**
 * When scheduled maintenance may run: a daily window in America/New_York
 * (03:00–06:00 local, following daylight saving time). A task becomes due once
 * its interval has passed since its last success, at the start of that day's
 * window; a missed window simply catches up in the next one. Run now bypasses
 * the window. Pure functions so the rules are easy to test.
 */
export const MAINTENANCE_TIME_ZONE = "America/New_York";
export const MAINTENANCE_WINDOW = { startHour: 3, endHour: 6 } as const;
const DAY_MS = 24 * 60 * 60_000;

const formatter = new Intl.DateTimeFormat("en-US", {
  timeZone: MAINTENANCE_TIME_ZONE, hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

interface LocalTime { year: number; month: number; day: number; hour: number; minute: number; second: number }
function localTime(instant: Date): LocalTime {
  const parts = Object.fromEntries(formatter.formatToParts(instant).filter(part => part.type !== "literal").map(part => [part.type, Number(part.value)]));
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour % 24, minute: parts.minute, second: parts.second };
}

/** Minutes the zone is ahead of UTC at this instant (negative in New York). */
function offsetMinutes(instant: Date) {
  const local = localTime(instant);
  return Math.round((Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second) - Math.floor(instant.getTime() / 1000) * 1000) / 60_000);
}

/** The instant a local wall-clock time occurs. The window never starts inside a DST gap. */
function zonedInstant(year: number, month: number, day: number, hour: number) {
  const wall = Date.UTC(year, month - 1, day, hour);
  let guess = wall - offsetMinutes(new Date(wall)) * 60_000;
  guess = wall - offsetMinutes(new Date(guess)) * 60_000;
  return new Date(guess);
}

export function inMaintenanceWindow(now: Date) {
  const hour = localTime(now).hour;
  return hour >= MAINTENANCE_WINDOW.startHour && hour < MAINTENANCE_WINDOW.endHour;
}

/** The window's start on the local calendar day containing `instant`. */
export function windowStartOn(instant: Date) {
  const local = localTime(instant);
  return zonedInstant(local.year, local.month, local.day, MAINTENANCE_WINDOW.startHour);
}

/** The earliest window start at or after `instant`; inside a window, that window's start. */
export function nextWindowStart(instant: Date) {
  const today = windowStartOn(instant);
  if (inMaintenanceWindow(instant) || today.getTime() >= instant.getTime()) return today;
  return windowStartOn(new Date(today.getTime() + DAY_MS + 3 * 60 * 60_000));
}

/** Due at the window on the day `intervalDays` after the last success. */
export function nextDueAfterSuccess(succeededAt: Date, intervalDays: number) {
  return windowStartOn(new Date(succeededAt.getTime() + intervalDays * DAY_MS));
}

/** Retries back off within the window (15 min, 30 min, 1 h, then 2 h), never a full interval. */
export function retryAt(failedAt: Date, consecutiveFailures: number) {
  const delay = Math.min(2 * 60 * 60_000, 15 * 60_000 * 2 ** Math.max(0, consecutiveFailures - 1));
  return new Date(failedAt.getTime() + delay);
}

export interface ScheduleState { nextDueAt: string | null; runRequestedAt: string | null; cursor: unknown }

/**
 * Whether a task should run now. Run now and its continuation batches ignore the
 * window; everything else (first runs, retries, scheduled batches) waits for it.
 */
export function isMaintenanceDue(state: ScheduleState | null, now: Date) {
  if (state?.runRequestedAt) return true;
  if (!inMaintenanceWindow(now)) return false;
  if (!state?.nextDueAt) return true;
  const due = Date.parse(state.nextDueAt);
  return !Number.isFinite(due) || due <= now.getTime();
}

/** When the task will next run, for display: now for Run now, else its due time moved into a window. */
export function nextMaintenanceRun(state: ScheduleState | null, now: Date) {
  if (state?.runRequestedAt) return now;
  const due = state?.nextDueAt ? Date.parse(state.nextDueAt) : NaN;
  const at = new Date(Math.max(Number.isFinite(due) ? due : now.getTime(), now.getTime()));
  return inMaintenanceWindow(at) ? at : nextWindowStart(at);
}
