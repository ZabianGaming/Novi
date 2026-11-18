import { scheduledMaintenanceAvailability } from "./config.ts";
import { MAINTENANCE_TIME_ZONE, MAINTENANCE_WINDOW, nextMaintenanceRun } from "./schedule.ts";
import { MaintenanceStorageError, supabaseMaintenanceStore, type MaintenanceState, type MaintenanceStore } from "./store.ts";
import { MAINTENANCE_TASKS } from "./tasks.ts";

export type MaintenanceStorageStatus = "ready" | "migration-required" | "unavailable" | "disabled";

/** What Settings shows: each task's schedule, last result and next run. Never throws for storage. */
export async function maintenanceOverview(store: MaintenanceStore = supabaseMaintenanceStore, now = new Date()) {
  const availability = scheduledMaintenanceAvailability();
  let states = new Map<string, MaintenanceState>(), storage: MaintenanceStorageStatus = "disabled", storageMessage: string | null = null;
  if (availability.enabled) {
    try { states = await store.list(); storage = "ready"; }
    catch (error) {
      storage = error instanceof MaintenanceStorageError && error.missingMigration ? "migration-required" : "unavailable";
      storageMessage = error instanceof Error ? error.message : "Scheduled maintenance storage is unavailable.";
    }
  }
  return {
    enabled: availability.enabled, reason: availability.reason, storage, storageMessage,
    window: { timeZone: MAINTENANCE_TIME_ZONE, startHour: MAINTENANCE_WINDOW.startHour, endHour: MAINTENANCE_WINDOW.endHour },
    tasks: MAINTENANCE_TASKS.map(task => {
      const state = states.get(task.key) ?? null;
      const leased = Boolean(state?.leaseExpiresAt && Date.parse(state.leaseExpiresAt) > now.getTime());
      return {
        key: task.key, name: task.name, description: task.description, conditions: task.conditions,
        intervalDays: task.intervalDays, batchLimit: task.batchLimit,
        status: state ? (state.status === "running" && !leased ? "interrupted" : state.status) : "idle",
        running: leased, pending: state?.cursor != null, runRequested: Boolean(state?.runRequestedAt),
        lastStartedAt: state?.lastStartedAt ?? null, lastFinishedAt: state?.lastFinishedAt ?? null, lastSuccessAt: state?.lastSuccessAt ?? null,
        nextDueAt: state?.nextDueAt ?? null,
        nextRunAt: availability.enabled && storage === "ready" ? nextMaintenanceRun(state, now).toISOString() : null,
        consecutiveFailures: state?.consecutiveFailures ?? 0, lastResult: state?.lastResult ?? null, lastError: state?.lastError ?? null,
      };
    }),
  };
}
