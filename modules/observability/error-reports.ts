import { createClient } from "@supabase/supabase-js";
import { cloudConfigurationConnection } from "../settings/server-configuration.ts";
import { D1ActivityRepository } from "./activity-repository.ts";
import { cloudActivityEnabled } from "./cloud-store.ts";
import { getRuntimeBindings } from "../runtime.ts";
import { sanitizeActivityDetail } from "./types.ts";

/**
 * Error reports (issue #18): failures worth triaging later. Only failures that stop
 * something the user asked for, or that point at a broken setup or service. Repeats
 * are grouped per hour into one row with a count, so they never flood the panel.
 */
export type ErrorSeverity = "warning" | "error";
export type ErrorSource = "server" | "web" | "tv";
export interface ErrorReport {
  /** A stable short code, e.g. `torbox.rate_limited`. */
  code: string;
  /** The area, e.g. `torbox`, `subtitles`, `playback`. */
  category: string;
  /** `error`: what the user asked for failed. `warning`: it worked after a fallback, or the setup needs attention. */
  severity: ErrorSeverity;
  message: string;
  source?: ErrorSource;
  /** What failed, e.g. `series:81189:s5:e3`, `movie:1234`, an indexer or a section name. */
  subject?: string | null;
  userId?: string | null;
  deviceId?: string | null;
  requestId?: string | null;
  /** Small, non-sensitive context. Keys that look like paths, URLs or credentials are redacted. */
  detail?: Record<string, unknown> | null;
}
export interface StoredErrorReport extends Required<Pick<ErrorReport, "code" | "category" | "severity" | "message">> {
  id: string; source: ErrorSource; subject: string | null; userId: string | null; deviceId: string | null; requestId: string | null;
  detail: Record<string, unknown> | null; occurrences: number; firstSeenAt: string; lastSeenAt: string;
}
export interface ErrorSummary {
  code: string; category: string; severity: ErrorSeverity; occurrences: number; subjects: number; reporters: number;
  firstSeenAt: string; lastSeenAt: string; message: string; days: Record<string, number>;
}
export interface ErrorReportFilters { severity?: ErrorSeverity; source?: ErrorSource; category?: string; code?: string; limit?: number }
export interface ErrorReportStore {
  report(record: ErrorReport): Promise<"stored" | "limited">;
  list(filters?: ErrorReportFilters): Promise<StoredErrorReport[]>;
  summary(days?: number): Promise<ErrorSummary[]>;
}

export const ERROR_CODE = /^[a-z][a-z0-9_.-]{1,79}$/;
export const ERROR_CATEGORY = /^[a-z][a-z0-9-]{1,39}$/;
const SOURCES: readonly ErrorSource[] = ["server", "web", "tv"];

/** Drops query strings and fragments from links, which can carry signatures, tickets or keys. */
export function redactLinks(text: string): string {
  return text.replace(/\b((?:https?|wss?):\/\/[^\s?#]+)[?#]\S*/gi, "$1?…");
}

/** A clean report, or null when the code, category or severity is not valid. */
export function normalizeErrorReport(input: ErrorReport): Required<ErrorReport> | null {
  if (!input || !ERROR_CODE.test(String(input.code)) || !ERROR_CATEGORY.test(String(input.category))) return null;
  if (input.severity !== "error" && input.severity !== "warning") return null;
  const source = input.source ?? "server";
  if (!SOURCES.includes(source)) return null;
  const text = (value: unknown, max: number) => typeof value === "string" && value.trim() ? value.trim().replace(/\s+/g, " ").slice(0, max) : null;
  const plain = (value: unknown, max: number) => typeof value === "string" ? text(redactLinks(value), max) : null;
  let detail = input.detail && typeof input.detail === "object" && !Array.isArray(input.detail) ? sanitizeActivityDetail(input.detail) : null;
  if (detail && JSON.stringify(detail).length > 4000) detail = { truncated: true };
  return {
    code: input.code, category: input.category, severity: input.severity, source,
    message: plain(input.message, 500) ?? input.code, subject: plain(input.subject, 200),
    userId: text(input.userId, 200), deviceId: text(input.deviceId, 200), requestId: text(input.requestId, 200), detail,
  };
}

type Result<T = unknown> = PromiseLike<{ data: T; error: unknown }>;
interface Client { rpc(name: string, args: Record<string, unknown>): Result }
let sharedClient: { key: string; client: Client } | null = null;

/**
 * Hosted store. Prunes reports older than 90 days only on production (`prune`
 * defaults from NOVI_DEPLOYMENT_ENVIRONMENT): preview shares the database and keeps cleanup disabled.
 */
export function supabaseErrorReports(options: { client?: Client; serverId?: string; prune?: boolean } = {}): ErrorReportStore {
  const prune = options.prune ?? process.env.NOVI_DEPLOYMENT_ENVIRONMENT === "production";
  const connection = () => {
    if (options.client && options.serverId) return { client: options.client, serverId: options.serverId };
    const { url, secret, serverId } = cloudConfigurationConnection();
    // One client per isolate and configuration, instead of one per report.
    const key = `${url}|${serverId}|${secret}`;
    if (sharedClient?.key !== key) sharedClient = { key, client: createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }) as unknown as Client };
    return { serverId, client: sharedClient.client };
  };
  const call = async <T>(name: string, args: Record<string, unknown>) => {
    const { client, serverId } = connection();
    const { data, error } = await client.rpc(name, { ...args, p_server_id: serverId });
    if (error) throw error;
    return data as T;
  };
  type Row = { id: string; severity: ErrorSeverity; source: ErrorSource; category: string; code: string; message: string; subject: string | null; user_id: string | null; device_id: string | null; request_id: string | null; detail: Record<string, unknown> | null; occurrences: number; first_seen_at: string; last_seen_at: string };
  type SummaryRow = { code: string; category: string; severity: ErrorSeverity; occurrences: number; subjects: number; reporters: number; first_seen_at: string; last_seen_at: string; message: string; days: Record<string, number> | null };
  return {
    async report(record) {
      const clean = normalizeErrorReport(record);
      if (!clean) throw new TypeError("Invalid error report.");
      const result = await call<string>("novi_report_error", { p_record: clean, p_prune: prune });
      return result === "limited" ? "limited" : "stored";
    },
    async list(filters = {}) {
      const rows = await call<Row[]>("novi_list_error_reports", { p_filters: { ...filters, limit: Math.max(1, Math.min(500, Math.trunc(filters.limit ?? 100))) } });
      return (rows || []).map(row => ({
        id: row.id, severity: row.severity, source: row.source, category: row.category, code: row.code, message: row.message,
        subject: row.subject, userId: row.user_id, deviceId: row.device_id, requestId: row.request_id, detail: row.detail,
        occurrences: row.occurrences, firstSeenAt: row.first_seen_at, lastSeenAt: row.last_seen_at,
      }));
    },
    async summary(days = 14) {
      const rows = await call<SummaryRow[]>("novi_error_report_summary", { p_days: days });
      return (rows || []).map(row => ({
        code: row.code, category: row.category, severity: row.severity, occurrences: row.occurrences, subjects: row.subjects, reporters: row.reporters,
        firstSeenAt: row.first_seen_at, lastSeenAt: row.last_seen_at, message: row.message, days: row.days || {},
      }));
    },
  };
}

/**
 * Local server store: errors become activity-log records (no grouping), so the
 * existing activity panel shows them. Summaries are built from recent records.
 */
export function activityErrorReports(database: D1Database | undefined): ErrorReportStore {
  const activity = new D1ActivityRepository(database);
  const list = async (filters: ErrorReportFilters = {}): Promise<StoredErrorReport[]> => {
    const severities: ErrorSeverity[] = filters.severity ? [filters.severity] : ["error", "warning"];
    const records = (await Promise.all(severities.map(severity => activity.list({ severity, ...(filters.category ? { category: filters.category } : {}), limit: 200 })))).flat();
    return records.filter(record => record.detail?.errorReport === true && (!filters.code || record.eventType === filters.code) && (!filters.source || record.detail?.source === filters.source))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, filters.limit ?? 100)
      .map(record => ({
        id: record.id, severity: record.severity as ErrorSeverity, source: (record.detail?.source as ErrorSource) || "server", category: record.category,
        code: record.eventType, message: record.message, subject: typeof record.detail?.subject === "string" ? record.detail.subject : null,
        userId: record.userId, deviceId: record.deviceId, requestId: typeof record.detail?.requestId === "string" ? record.detail.requestId : null,
        detail: record.detail, occurrences: 1, firstSeenAt: record.createdAt, lastSeenAt: record.createdAt,
      }));
  };
  return {
    async report(record) {
      const clean = normalizeErrorReport(record);
      if (!clean) throw new TypeError("Invalid error report.");
      await activity.append({
        id: crypto.randomUUID(), severity: clean.severity, category: clean.category, eventType: clean.code, userId: clean.userId, deviceId: clean.deviceId,
        itemId: null, sessionId: null, taskRunId: null, message: clean.message, createdAt: new Date().toISOString(),
        detail: { ...(clean.detail ?? {}), errorReport: true, source: clean.source, subject: clean.subject, requestId: clean.requestId },
      });
      return "stored";
    },
    list,
    async summary(days = 14) { return summarizeErrorReports(await list({ limit: 200 }), days); },
  };
}

/** Groups reports by code: totals and a count per day. */
export function summarizeErrorReports(reports: StoredErrorReport[], days = 14, now = Date.now()): ErrorSummary[] {
  const since = now - days * 86_400_000, groups = new Map<string, ErrorSummary & { subjectSet: Set<string>; reporterSet: Set<string> }>();
  for (const report of reports) {
    if (Date.parse(report.lastSeenAt) < since) continue;
    const key = `${report.category}\u0000${report.code}`;
    let group = groups.get(key);
    if (!group) {
      group = { code: report.code, category: report.category, severity: report.severity, occurrences: 0, subjects: 0, reporters: 0, firstSeenAt: report.firstSeenAt, lastSeenAt: report.lastSeenAt, message: report.message, days: {}, subjectSet: new Set(), reporterSet: new Set() };
      groups.set(key, group);
    }
    group.occurrences += report.occurrences;
    if (report.severity === "error") group.severity = "error";
    if (report.subject) group.subjectSet.add(report.subject);
    const reporter = report.deviceId || report.userId; if (reporter) group.reporterSet.add(reporter);
    if (report.firstSeenAt < group.firstSeenAt) group.firstSeenAt = report.firstSeenAt;
    if (report.lastSeenAt > group.lastSeenAt) { group.lastSeenAt = report.lastSeenAt; group.message = report.message; }
    const day = report.firstSeenAt.slice(0, 10); group.days[day] = (group.days[day] ?? 0) + report.occurrences;
  }
  return [...groups.values()].sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt))
    .map(({ subjectSet, reporterSet, ...group }) => ({ ...group, subjects: subjectSet.size, reporters: reporterSet.size }));
}

/** The store for this deployment, or null when none is configured. */
export function errorReportStore(database?: D1Database): ErrorReportStore | null {
  try { if (cloudActivityEnabled()) return supabaseErrorReports(); } catch { return null; }
  return database ? activityErrorReports(database) : null;
}

/** The same failure from this isolate is written at most every 10 seconds (the stored count is then approximate). */
const THROTTLE_MS = 10_000;
const recentlyReported = new Map<string, number>();
let storeOverride: ErrorReportStore | null | undefined;
/** Tests only: route reports to a fake store (or `undefined` to restore the default). */
export function setErrorReportStoreForTests(store: ErrorReportStore | null | undefined) { storeOverride = store; recentlyReported.clear(); }

/**
 * Records a failure without ever throwing or delaying a response by more than
 * `timeoutMs`. Use it on failure paths only.
 */
export async function reportError(record: ErrorReport, options: { database?: D1Database; timeoutMs?: number; now?: number } = {}): Promise<boolean> {
  const clean = normalizeErrorReport(record);
  if (!clean) return false;
  const now = options.now ?? Date.now();
  const key = [clean.source, clean.code, clean.subject, clean.userId, clean.deviceId].join("|");
  if (now - (recentlyReported.get(key) ?? -Infinity) < THROTTLE_MS) return false;
  recentlyReported.set(key, now);
  if (recentlyReported.size > 500) recentlyReported.delete(recentlyReported.keys().next().value!);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    let database = options.database;
    if (storeOverride === undefined && !database) {
      try { database = getRuntimeBindings().DB; } catch { database = undefined; }
    }
    const store = storeOverride !== undefined ? storeOverride : errorReportStore(database);
    if (!store) return false;
    await Promise.race([
      store.report(clean),
      new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error("Error report deadline.")), options.timeoutMs ?? 1500); }),
    ]);
    return true;
  } catch { return false; }
  finally { if (timer !== undefined) clearTimeout(timer); }
}
