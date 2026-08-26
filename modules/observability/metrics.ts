const ALLOWED_METRICS = new Set(["playback_sessions_active", "transcodes_active", "task_runs_total", "task_failures_total", "library_refresh_total", "provider_failures_total", "sse_connections_active", "connections_lan_total", "connections_public_total"]);
const values = new Map<string, number>();
export function incrementMetric(name: string, amount = 1) { if (!ALLOWED_METRICS.has(name)) throw new TypeError("Metric name is not registered."); values.set(name, (values.get(name) ?? 0) + amount); }
export function setMetric(name: string, value: number) { if (!ALLOWED_METRICS.has(name) || !Number.isFinite(value)) throw new TypeError("Metric is invalid."); values.set(name, value); }
export function metricsSnapshot() { return [...ALLOWED_METRICS].map((name) => ({ name, value: values.get(name) ?? 0 })); }

/** Durable gauges and counters reconstructed from D1 so every application
 * instance reports the same operational truth after restarts and failover. */
export async function durableMetricsSnapshot(database: D1Database) {
  const [sessions, transcodes, tasks, failures, devices] = await Promise.all([
    database.prepare("SELECT count(*) AS value FROM playback_sessions WHERE state IN ('created','opening','ready','playing','paused')").first<{ value: number }>(),
    database.prepare("SELECT count(*) AS value FROM transcode_jobs WHERE state IN ('starting','running')").first<{ value: number }>(),
    database.prepare("SELECT count(*) AS value FROM job_runs").first<{ value: number }>(),
    database.prepare("SELECT count(*) AS value FROM job_runs WHERE state = 'failed'").first<{ value: number }>(),
    database.prepare("SELECT sum(CASE WHEN last_lan_seen_at IS NOT NULL THEN 1 ELSE 0 END) AS lan, sum(CASE WHEN last_public_seen_at IS NOT NULL THEN 1 ELSE 0 END) AS public FROM devices WHERE revoked_at IS NULL").first<{ lan: number | null; public: number | null }>(),
  ]);
  const durable = new Map<string, number>([
    ["playback_sessions_active", Number(sessions?.value ?? 0)],
    ["transcodes_active", Number(transcodes?.value ?? 0)],
    ["task_runs_total", Number(tasks?.value ?? 0)],
    ["task_failures_total", Number(failures?.value ?? 0)],
    ["connections_lan_total", Number(devices?.lan ?? 0)],
    ["connections_public_total", Number(devices?.public ?? 0)],
  ]);
  return [...ALLOWED_METRICS].map((name) => ({ name, value: durable.get(name) ?? values.get(name) ?? 0, durable: durable.has(name) }));
}
