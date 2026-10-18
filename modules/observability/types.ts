export type HealthStatus = "healthy" | "degraded" | "unavailable";
export interface DependencyHealth { key: string; status: HealthStatus; required: boolean; checkedAt: string; latencyMs?: number; message?: string }
export interface SystemHealth { status: HealthStatus; live: boolean; ready: boolean; checkedAt: string; dependencies: DependencyHealth[] }
export type ActivitySeverity = "debug" | "info" | "warning" | "error";
export interface ActivityRecord { id: string; severity: ActivitySeverity; category: string; eventType: string; userId: string | null; deviceId: string | null; itemId: string | null; sessionId: string | null; taskRunId: string | null; message: string; detail: Record<string, unknown> | null; createdAt: string }

const SENSITIVE_KEYS = /(?:path|url|token|secret|credential|password|magnet|authorization|cookie)/i;
export function sanitizeActivityDetail(detail: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!detail) return null;
  const sanitize = (value: unknown, depth: number): unknown => {
    if (depth >= 8) return "[truncated]";
    if (Array.isArray(value)) return value.map(child => sanitize(child, depth + 1));
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, SENSITIVE_KEYS.test(key) ? "[redacted]" : sanitize(child, depth + 1)]));
  };
  return sanitize(detail, 0) as Record<string, unknown>;
}
