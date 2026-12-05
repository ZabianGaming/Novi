import { ensureNoviSchema } from "../persistence.ts";
import { jobRpc } from "../jobs/cloud-store.ts";
import { cloudEventsEnabled } from "../events/cloud-store.ts";
import { maintenanceTickReady } from "../maintenance/trigger.ts";

type ReadinessKey = "events" | "catalog" | "playback";

async function cloudMaintenanceReadiness(keys: ReadinessKey[]): Promise<Partial<Record<ReadinessKey, boolean>>> {
  if (!keys.length) return {};
  return jobRpc("novi_maintenance_readiness", { p_keys: keys });
}

/** Readiness is advisory; the executor still owns the atomic claim/change. */
export async function maintenanceReadiness(database: D1Database | undefined, keys: Set<string>, now: Date) {
  const cloudKeys: ReadinessKey[] = [];
  if (keys.has("events.dispatch")) {
    if (cloudEventsEnabled()) cloudKeys.push("events");
    cloudKeys.push("catalog");
  }
  if (keys.has("playback.expire-sessions")) cloudKeys.push("playback");
  const cloud = await cloudMaintenanceReadiness(cloudKeys);
  const ready = new Map<string, boolean>();
  const exists = async (sql: string, ...values: string[]) => {
    if (!database) throw new Error("Local task storage is unavailable.");
    await ensureNoviSchema(database);
    return Boolean(await database.prepare(sql).bind(...values).first());
  };
  if (keys.has("events.dispatch")) ready.set("events.dispatch", Boolean(cloud.catalog) || (cloudEventsEnabled() ? Boolean(cloud.events) : await exists("SELECT 1 FROM event_outbox WHERE published_at IS NULL AND dead_lettered_at IS NULL AND next_attempt_at <= ? LIMIT 1", now.toISOString())));
  if (keys.has("playback.expire-sessions")) ready.set("playback.expire-sessions", Boolean(cloud.playback));
  // Outside the maintenance window this needs no storage access and queues nothing.
  if (keys.has("maintenance.run-due")) ready.set("maintenance.run-due", maintenanceTickReady(now));
  return ready;
}
