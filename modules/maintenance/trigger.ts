import { scheduledMaintenanceAvailability } from "./config.ts";
import { runDueMaintenance, type MaintenanceTaskOutcome } from "./runner.ts";
import { inMaintenanceWindow } from "./schedule.ts";
import { supabaseMaintenanceStore } from "./store.ts";

/**
 * Entry points for the triggers that drive scheduled maintenance:
 * - local Novi: the `maintenance.run-due` task in the existing task framework,
 *   queued by the media worker's task tick;
 * - production Worker: its Cron Trigger (worker/index.ts);
 * - Settings > Scheduled maintenance: Run now.
 */
let continuationPending = false;

/**
 * Whether the local tick should keep running outside the window. Any partial run
 * turns it on; only a full sweep turns it off, so a Run now that finishes never
 * cancels a sweep's unfinished task.
 */
export function nextContinuationPending(previous: boolean, outcomes: readonly MaintenanceTaskOutcome[], forced: boolean) {
  if (outcomes.some(outcome => outcome.ran && outcome.status === "partial")) return true;
  return forced ? previous : false;
}

const inFlight = new Map<string, Promise<unknown>>();

/** Cheap pre-check for the local tick: no storage access outside the window. */
export function maintenanceTickReady(now: Date) {
  return scheduledMaintenanceAvailability().enabled && (inMaintenanceWindow(now) || continuationPending);
}

export async function runMaintenanceTick(options: { force?: string; maxBatches?: number; signal?: AbortSignal } = {}) {
  const availability = scheduledMaintenanceAvailability();
  if (!availability.enabled) return { skipped: true as const, reason: availability.reason, outcomes: [] as MaintenanceTaskOutcome[] };
  const key = options.force ?? "sweep";
  // One sweep per isolate at a time; durable leases also cover other isolates.
  if (inFlight.has(key)) return { skipped: true as const, reason: "A maintenance run is already in progress.", outcomes: [] as MaintenanceTaskOutcome[] };
  const run = runDueMaintenance({ force: options.force, maxBatches: options.maxBatches, signal: options.signal });
  inFlight.set(key, run);
  try {
    const outcomes = await run;
    continuationPending = nextContinuationPending(continuationPending, outcomes, Boolean(options.force));
    return { skipped: false as const, reason: null, outcomes };
  } finally { inFlight.delete(key); }
}

/** Production Worker Cron Trigger: hydrate provider settings, then one bounded sweep. */
export async function runHostedMaintenance(signal = AbortSignal.timeout(25_000)) {
  const availability = scheduledMaintenanceAvailability();
  if (!availability.enabled) return { skipped: true as const, reason: availability.reason, outcomes: [] as MaintenanceTaskOutcome[] };
  const { hydrateRuntimeConfiguration } = await import("../settings/runtime-configuration.ts");
  await hydrateRuntimeConfiguration();
  return runMaintenanceTick({ maxBatches: 2, signal });
}

const ownership = { checkedAt: 0, owned: false };
/**
 * Whether scheduled maintenance has taken over the My Content cleanup here: it is
 * enabled for this deployment and its storage (migration 202611170002) exists.
 * Until then the previous page-load cleanup keeps running unchanged.
 */
export async function maintenanceOwnsMyContentCleanup(now = Date.now()) {
  if (!scheduledMaintenanceAvailability().enabled) return false;
  if (now - ownership.checkedAt < 60 * 60_000) return ownership.owned;
  // Any doubt (missing migration, outage) keeps the previous cleanup, whose own
  // 30-day database gate still applies.
  try { await supabaseMaintenanceStore.list(); ownership.owned = true; }
  catch { ownership.owned = false; }
  ownership.checkedAt = now;
  return ownership.owned;
}
