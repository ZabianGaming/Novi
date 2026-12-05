import { jobRpc } from "../jobs/cloud-store.ts";

type ReadinessKey = "events" | "catalog" | "playback";

async function cloudMaintenanceReadiness(keys: ReadinessKey[]): Promise<Partial<Record<ReadinessKey, boolean>>> {
  if (!keys.length) return {};
  return jobRpc("novi_maintenance_readiness", { p_keys: keys });
}

/** Readiness is advisory; the executor still owns the atomic claim/change. */
export async function maintenanceReadiness(_database: D1Database | undefined, keys: Set<string>, _now: Date) {
  const cloudKeys: ReadinessKey[] = [];
  if (keys.has("events.dispatch")) cloudKeys.push("events", "catalog");
  if (keys.has("playback.expire-sessions")) cloudKeys.push("playback");
  const cloud = await cloudMaintenanceReadiness(cloudKeys);
  const ready = new Map<string, boolean>();
  if (keys.has("events.dispatch")) ready.set("events.dispatch", Boolean(cloud.catalog) || Boolean(cloud.events));
  if (keys.has("playback.expire-sessions")) ready.set("playback.expire-sessions", Boolean(cloud.playback));
  return ready;
}
