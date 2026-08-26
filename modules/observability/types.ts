export type HealthStatus = "healthy" | "degraded" | "unavailable";
export interface DependencyHealth { key: string; status: HealthStatus; required: boolean; checkedAt: string; latencyMs?: number; message?: string }
export interface SystemHealth { status: HealthStatus; live: boolean; ready: boolean; checkedAt: string; dependencies: DependencyHealth[] }
export type ActivitySeverity = "debug" | "info" | "warning" | "error";
export interface ActivityRecord { id: string; severity: ActivitySeverity; category: string; eventType: string; userId: string | null; deviceId: string | null; itemId: string | null; sessionId: string | null; taskRunId: string | null; message: string; detail: Record<string, unknown> | null; createdAt: string }

const SENSITIVE_KEYS = /(?:path|url|token|secret|credential|password|magnet|authorization|cookie)/i;
export function sanitizeActivityDetail(detail: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!detail) return null;
  return Object.fromEntries(Object.entries(detail).map(([key, value]) => [key, SENSITIVE_KEYS.test(key) ? "[redacted]" : value]));
}
