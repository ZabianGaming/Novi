import { enqueueTask, listTaskDefinitions, seedTaskDefinitions } from "./repository.ts";

export async function enqueueDueTasks(database: D1Database, now = new Date(), executableKeys?: Iterable<string>) {
  await seedTaskDefinitions(database);
  const definitions = await listTaskDefinitions(database);
  const executable = executableKeys ? new Set(executableKeys) : null;
  let queued = 0;
  for (const definition of definitions) {
    if (!definition.enabled) continue;
    if (executable && !executable.has(definition.taskKey)) continue;
    const interval = intervalSeconds(JSON.stringify(definition.defaultTrigger));
    if (interval === null) continue;
    const bucket = Math.floor(now.getTime() / (interval * 1_000));
    const idempotencyKey = `schedule:${definition.taskKey}:${bucket}`;
    const stamp = now.toISOString();
    const result = await enqueueTask(database, { taskKey: definition.taskKey, idempotencyKey,
      maxRuntimeMs: definition.maxRuntimeSeconds * 1_000, maxAttempts: definition.maxAttempts,
      concurrencyGroup: definition.concurrencyGroup, trigger: "schedule" }, stamp);
    queued += result.inserted ? 1 : 0;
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
