import { getNoviUser } from "@/modules/accounts/supabase-server";
import { errorReportStore, normalizeErrorReport, type ErrorReport } from "@/modules/observability/error-reports";
import { getRuntimeBindings } from "@/modules/runtime";
import { json, problemFor, readJson } from "@/modules/http/problem";
const problem = problemFor("Error report error");

/**
 * Errors reported by the web app and the TV app (issue #18). Signed-in only; at
 * most 10 per request, and the database keeps at most 50 per device per hour.
 * App codes must start with their source (`web.` or `tv.`), so an app can never
 * pose as a server failure.
 */
export async function POST(request: Request) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to report errors.");
  const body = await readJson(request, () => problem(400, "invalid_error_report", "A JSON error report is required."));
  if (body instanceof Response) return body;
  const input = body as { source?: unknown; deviceId?: unknown; reports?: unknown } | null;
  const source = input?.source === "tv" || input?.source === "web" ? input.source : null;
  const deviceId = typeof input?.deviceId === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(input.deviceId) ? input.deviceId : null;
  if (!source || !Array.isArray(input?.reports) || input.reports.length < 1 || input.reports.length > 10) {
    return problem(400, "invalid_error_report", "Send 1 to 10 reports from the web or TV app.");
  }
  const reports = input.reports.map(raw => {
    const value = raw as Partial<ErrorReport> | null;
    if (!value || typeof value.code !== "string" || !value.code.startsWith(`${source}.`)) return null;
    return normalizeErrorReport({
      code: value.code, category: String(value.category ?? ""), severity: value.severity as ErrorReport["severity"],
      message: String(value.message ?? ""), subject: typeof value.subject === "string" ? value.subject : null,
      detail: value.detail && typeof value.detail === "object" ? value.detail as Record<string, unknown> : null,
      source, userId: user.id, deviceId,
    });
  });
  if (reports.some(report => !report)) return problem(400, "invalid_error_report", "An error report is invalid.");
  let database: D1Database | undefined;
  try { database = getRuntimeBindings().DB; } catch { database = undefined; }
  const store = errorReportStore(database);
  if (!store) return problem(503, "error_reports_unavailable", "Error reports are unavailable.");
  let stored = 0, limited = 0;
  try {
    for (const report of reports) {
      if ((await store.report(report!)) === "stored") stored++;
      else limited++;
    }
  } catch {
    return problem(503, "error_reports_unavailable", "Error reports are temporarily unavailable.");
  }
  return json({ stored, limited });
}
