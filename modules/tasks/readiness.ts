import { ensureNoviSchema } from "../persistence.ts";
import { cloudCatalogEnabled } from "../media-items/cloud-catalog.ts";
import { jobRpc } from "../jobs/cloud-store.ts";
import { cloudEventsEnabled } from "../events/cloud-store.ts";
import { cloudPlaybackEnabled } from "../playback/cloud-session-store.ts";
import { cloudQueueEnabled, queueRecords } from "../acquisition/cloud-queue.ts";
import { listKeptRetentionPolicies } from "../library/retention.ts";
import { cloudPolicyEnabled } from "../settings/cloud-policy-store.ts";
import { acquisitionReconciliationVersion } from "./wake.ts";
import { maintenanceTickReady } from "../maintenance/trigger.ts";

type ReadinessKey = "events" | "catalog" | "playback" | "acquisitions" | "retention" | "pending_acquisitions" | "sessions" | "jobs" | "event_backlog";

async function cloudMaintenanceReadiness(keys: ReadinessKey[]): Promise<Partial<Record<ReadinessKey, boolean>>> {
  if (!keys.length) return {};
  return jobRpc("novi_maintenance_readiness", { p_keys: keys });
}

/** Readiness is advisory; the executor still owns the atomic claim/change. */
export async function maintenanceReadiness(database: D1Database | undefined, keys: Set<string>, now: Date) {
  const cloudKeys: ReadinessKey[] = [];
  if (keys.has("events.dispatch")) {
    if (cloudEventsEnabled()) cloudKeys.push("events");
    if (cloudCatalogEnabled()) cloudKeys.push("catalog");
  }
  if (keys.has("playback.expire-sessions") && cloudPlaybackEnabled()) cloudKeys.push("playback");
  const cloud = await cloudMaintenanceReadiness(cloudKeys);
  const ready = new Map<string, boolean>();
  const exists = async (sql: string, ...values: string[]) => {
    if (!database) throw new Error("Local task storage is unavailable.");
    await ensureNoviSchema(database);
    return Boolean(await database.prepare(sql).bind(...values).first());
  };
  if (keys.has("events.dispatch")) ready.set("events.dispatch", Boolean(cloud.catalog) || (cloudEventsEnabled() ? Boolean(cloud.events) : await exists("SELECT 1 FROM event_outbox WHERE published_at IS NULL AND dead_lettered_at IS NULL AND next_attempt_at <= ? LIMIT 1", now.toISOString())));
  if (keys.has("playback.expire-sessions")) ready.set("playback.expire-sessions", cloudPlaybackEnabled() ? Boolean(cloud.playback) : await exists("SELECT 1 FROM playback_sessions WHERE state IN ('created','opening','ready','playing','paused') AND last_heartbeat_at < ? LIMIT 1", new Date(now.getTime() - 90_000).toISOString()));
  // Outside the maintenance window this needs no storage access and queues nothing.
  if (keys.has("maintenance.run-due")) ready.set("maintenance.run-due", maintenanceTickReady(now));
  if (keys.has("playback.reconcile-transcodes")) ready.set("playback.reconcile-transcodes", await exists("SELECT 1 FROM transcode_jobs WHERE state IN ('starting','running') LIMIT 1"));
  return ready;
}

// Per-process timing is only an optimization. Restarting performs reconciliation
// again; durable acquisition leases continue to coordinate multiple processes.
const reconciledAt = new WeakMap<D1Database, number>();
const reconciledVersions = new WeakMap<D1Database, number>();
export async function acquisitionTickReadiness(database: D1Database, now = Date.now()) {
  const version = acquisitionReconciliationVersion();
  const reconcileDue = now - (reconciledAt.get(database) ?? -Infinity) >= 12 * 60 * 60_000
    || reconciledVersions.get(database) !== version;
  const cloud = await cloudMaintenanceReadiness([
    ...(cloudQueueEnabled() ? ["acquisitions" as const, "pending_acquisitions" as const] : []),
    ...(reconcileDue && cloudPolicyEnabled() ? ["retention" as const] : []),
  ]);
  let active = Boolean(cloud.acquisitions);
  let pending = Boolean(cloud.pending_acquisitions);
  if (!cloudQueueEnabled()) {
    const [video, audio] = await Promise.all([
      queueRecords<{ next_attempt_at: string | null }>(database, "acquisitions", { mode: "library" }, { states: ["searching", "preparing", "importing"], limit: 50 }),
      queueRecords(database, "audiobook_acquisitions", {}, { states: ["preparing", "importing"], retryExdev: true, limit: 1 }),
    ]);
    active = video.some(row => !row.next_attempt_at || Date.parse(row.next_attempt_at) <= now) || audio.length > 0;
    pending = video.length > 0 || audio.length > 0;
  }
  let reconcile = false;
  if (reconcileDue) {
    await ensureNoviSchema(database);
    const assets = await database.prepare("SELECT 1 FROM media_assets WHERE state = 'stored' LIMIT 1").first();
    reconcile = Boolean(assets) || (cloudPolicyEnabled() ? Boolean(cloud.retention) : (await listKeptRetentionPolicies(database)).length > 0);
  }
  return { needed: active || reconcile, pending, reconcileDue, reconciliationVersion: version };
}

export function markAcquisitionReconciled(database: D1Database, version = acquisitionReconciliationVersion()) {
  reconciledAt.set(database, Date.now()); reconciledVersions.set(database, version);
}

/** Future retries and live sessions keep monitoring alive after the browser closes. */
export async function needsTaskMonitoring(database: D1Database) {
  const cloud = await cloudMaintenanceReadiness([
    ...(process.env.NOVI_JOB_STORE === "supabase" ? ["jobs" as const] : []),
    ...(cloudPlaybackEnabled() ? ["sessions" as const] : []),
    ...(cloudEventsEnabled() ? ["event_backlog" as const] : cloudCatalogEnabled() ? ["catalog" as const] : []),
  ]);
  await ensureNoviSchema(database);
  if (cloud.jobs || cloud.sessions || cloud.event_backlog || cloud.catalog) return true;
  if (await database.prepare("SELECT 1 FROM transcode_jobs WHERE state IN ('starting','running') LIMIT 1").first()) return true;
  if (!cloudPlaybackEnabled() && await database.prepare("SELECT 1 FROM playback_sessions WHERE state IN ('created','opening','ready','playing','paused') LIMIT 1").first()) return true;
  if (!cloudEventsEnabled() && await database.prepare("SELECT 1 FROM event_outbox WHERE published_at IS NULL AND dead_lettered_at IS NULL LIMIT 1").first()) return true;
  return process.env.NOVI_JOB_STORE !== "supabase" && Boolean(await database.prepare("SELECT 1 FROM job_runs WHERE state IN ('queued','retry','running') AND task_key IN (SELECT task_key FROM task_definitions WHERE enabled=1) LIMIT 1").first());
}
