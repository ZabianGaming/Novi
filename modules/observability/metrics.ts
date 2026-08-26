const ALLOWED_METRICS = new Set(["playback_sessions_active", "transcodes_active", "task_runs_total", "task_failures_total", "library_refresh_total", "provider_failures_total", "sse_connections_active", "connections_lan_total", "connections_public_total"]);
const values = new Map<string, number>();
export function incrementMetric(name: string, amount = 1) { if (!ALLOWED_METRICS.has(name)) throw new TypeError("Metric name is not registered."); values.set(name, (values.get(name) ?? 0) + amount); }
export function setMetric(name: string, value: number) { if (!ALLOWED_METRICS.has(name) || !Number.isFinite(value)) throw new TypeError("Metric is invalid."); values.set(name, value); }
export function metricsSnapshot() { return [...ALLOWED_METRICS].map((name) => ({ name, value: values.get(name) ?? 0 })); }
