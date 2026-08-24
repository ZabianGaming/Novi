export interface QueueRow { id: string; state: string; next_attempt_at: string | null }

const BACKOFF_MS = [60_000, 300_000, 900_000];
const LIVE_STATES = ["searching", "preparing", "importing"];

/** Backoff for the next attempt, or null once an acquisition has earned a rest. */
export function nextAttemptAt(attempts: number, now: number) {
  const delay = BACKOFF_MS[attempts - 1];
  return delay === undefined ? null : new Date(now + delay).toISOString();
}

/**
 * Pick the acquisitions this tick may advance. Work already in flight is
 * preferred over new work, so a burst of newly marked seasons cannot starve
 * a transfer that has already begun.
 */
export function selectRunnable(rows: QueueRow[], concurrency: number, now: number) {
  const ready = rows.filter((row) => LIVE_STATES.includes(row.state) && (!row.next_attempt_at || Date.parse(row.next_attempt_at) <= now));
  const rank = (state: string) => LIVE_STATES.indexOf(state);
  return [...ready].sort((left, right) => rank(right.state) - rank(left.state)).slice(0, Math.max(1, concurrency));
}
