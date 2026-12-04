import { durableTaskCounts } from "../tasks/repository.ts";
import { D1PlaybackSessionRepository } from "../playback/session-repository.ts";
import { deviceConnectionCounts } from "../devices/registration.ts";

const ALLOWED_METRICS = new Set(["playback_sessions_active", "task_runs_total", "task_failures_total", "library_refresh_total", "provider_failures_total", "sse_connections_active", "connections_lan_total", "connections_public_total"]);
const values = new Map<string, number>();
export function incrementMetric(name: string, amount = 1) { if (!ALLOWED_METRICS.has(name)) throw new TypeError("Metric name is not registered."); values.set(name, (values.get(name) ?? 0) + amount); }
export function setMetric(name: string, value: number) { if (!ALLOWED_METRICS.has(name) || !Number.isFinite(value)) throw new TypeError("Metric is invalid."); values.set(name, value); }
export function metricsSnapshot() { return [...ALLOWED_METRICS].map((name) => ({ name, value: values.get(name) ?? 0 })); }

/** Durable gauges and counters reconstructed from selected stores so every application
 * instance reports the same operational truth after restarts and failover. */
export async function durableMetricsSnapshot(database: D1Database) {
  const [sessions, taskCounts, devices] = await Promise.all([
    new D1PlaybackSessionRepository(database).activeCount(),
    durableTaskCounts(database),
    deviceConnectionCounts(database),
  ]);
  const durable = new Map<string, number>([
    ["playback_sessions_active", Number(sessions ?? 0)],
    ["task_runs_total", taskCounts.tasks],
    ["task_failures_total", taskCounts.failures],
    ["connections_lan_total", Number(devices?.lan ?? 0)],
    ["connections_public_total", Number(devices?.public ?? 0)],
  ]);
  return [...ALLOWED_METRICS].map((name) => ({ name, value: durable.get(name) ?? values.get(name) ?? 0, durable: durable.has(name) }));
}
