import { enqueueTask, listTaskDefinitions, seedTaskDefinitions } from "./repository.ts";
import { cloudJobStoreEnabled } from "../jobs/cloud-store.ts";
import { maintenanceReadiness } from "./readiness.ts";

const schedules = new WeakMap<D1Database, { refreshedAt: number; definitions: Awaited<ReturnType<typeof listTaskDefinitions>>; buckets: Map<string, number> }>();

export async function enqueueDueTasks(database: D1Database, now = new Date(), executableKeys?: Iterable<string>) {
  let schedule = schedules.get(database);
  if (!schedule || now.getTime() - schedule.refreshedAt >= 60_000 || now.getTime() < schedule.refreshedAt) {
    await seedTaskDefinitions(database);
    schedule = { refreshedAt: now.getTime(), definitions: await listTaskDefinitions(database), buckets: schedule?.buckets ?? new Map() };
    schedules.set(database, schedule);
  }
  const definitions = schedule.definitions;
  const executable = executableKeys ? new Set(executableKeys) : null;
  const candidates = definitions.filter(definition => definition.enabled && (!executable || executable.has(definition.taskKey))
    // Cloud claims/worker ticks already recover expired leases atomically.
    && !(definition.taskKey === "jobs.recover-leases" && cloudJobStoreEnabled())
    && (() => {
      const interval = intervalSeconds(JSON.stringify(definition.defaultTrigger));
      return interval !== null && schedule.buckets.get(definition.taskKey) !== Math.floor(now.getTime() / (interval * 1_000));
    })());
  const readiness = await maintenanceReadiness(database, new Set(candidates.map(task => task.taskKey)), now);
  let queued = 0;
  for (const definition of candidates) {
    if (readiness.get(definition.taskKey) === false) continue;
    const interval = intervalSeconds(JSON.stringify(definition.defaultTrigger));
    if (interval === null) continue;
    const bucket = Math.floor(now.getTime() / (interval * 1_000));
    if (schedule.buckets.get(definition.taskKey) === bucket) continue;
    const idempotencyKey = `schedule:${definition.taskKey}:${bucket}`;
    const stamp = now.toISOString();
    const result = await enqueueTask(database, { taskKey: definition.taskKey, idempotencyKey,
      maxRuntimeMs: definition.maxRuntimeSeconds * 1_000, maxAttempts: definition.maxAttempts,
      concurrencyGroup: definition.concurrencyGroup, trigger: "schedule" }, stamp);
    queued += result.inserted ? 1 : 0;
    schedule.buckets.set(definition.taskKey, bucket);
  }
  return queued;
}

function intervalSeconds(value: string) {
  let trigger: Record<string, unknown>;
  try { trigger = JSON.parse(value) as Record<string, unknown>; } catch { return null; }
  if (typeof trigger.everySeconds === "number" && Number.isFinite(trigger.everySeconds)) return Math.max(5, Math.floor(trigger.everySeconds));
  if (trigger.cron === "hourly") return 60 * 60;
  if (trigger.cron === "daily") return 24 * 60 * 60;
  return null;
}
