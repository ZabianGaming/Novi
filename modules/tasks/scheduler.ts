import { ensureNoviSchema } from "../persistence.ts";
import { seedTaskDefinitions } from "./repository.ts";

interface DefinitionRow { taskKey: string; triggerJson: string; maxRuntimeSeconds: number }

export async function enqueueDueTasks(database: D1Database, now = new Date(), executableKeys?: Iterable<string>) {
  await seedTaskDefinitions(database);
  const definitions = await database.prepare("SELECT task_key AS taskKey, default_trigger_json AS triggerJson, max_runtime_seconds AS maxRuntimeSeconds FROM task_definitions WHERE enabled = 1").all<DefinitionRow>();
  const executable = executableKeys ? new Set(executableKeys) : null;
  let queued = 0;
  for (const definition of definitions.results) {
    if (executable && !executable.has(definition.taskKey)) continue;
    const interval = intervalSeconds(definition.triggerJson);
    if (interval === null) continue;
    const bucket = Math.floor(now.getTime() / (interval * 1_000));
    const idempotencyKey = `schedule:${definition.taskKey}:${bucket}`;
    const stamp = now.toISOString();
    const result = await database.prepare(`INSERT OR IGNORE INTO job_runs
      (id, task_key, idempotency_key, state, progress, attempts, available_at, payload_json, deadline_at, created_at, updated_at)
      VALUES (?, ?, ?, 'queued', 0, 0, ?, '{}', ?, ?, ?)`)
      .bind(crypto.randomUUID(), definition.taskKey, idempotencyKey, stamp, new Date(now.getTime() + definition.maxRuntimeSeconds * 1_000).toISOString(), stamp, stamp).run();
    queued += Number(result.meta.changes ?? 0);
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
