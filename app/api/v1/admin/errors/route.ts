import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { errorReportStore, type ErrorSeverity, type ErrorSource } from "@/modules/observability/error-reports";
import { getRuntimeBindings } from "@/modules/runtime";
import { json, problemFor } from "@/modules/http/problem";
const problem = problemFor("Error report error");

/** Settings > Diagnostics: errors grouped per code (`view=summary`) or the newest reports. */
export async function GET(request: Request) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to view errors.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can view errors.");
  let database: D1Database | undefined;
  try { database = getRuntimeBindings().DB; } catch { database = undefined; }
  const store = errorReportStore(database);
  if (!store) return problem(503, "error_reports_unavailable", "Error reports are unavailable.");
  const parameters = new URL(request.url).searchParams;
  const days = Math.max(1, Math.min(90, Number.parseInt(parameters.get("days") || "14", 10) || 14));
  const severity = parameters.get("severity"), source = parameters.get("source");
  const code = parameters.get("code"), category = parameters.get("category");
  try {
    const [summary, reports] = await Promise.all([
      store.summary(days),
      store.list({
        ...(severity === "error" || severity === "warning" ? { severity: severity as ErrorSeverity } : {}),
        ...(source === "server" || source === "web" || source === "tv" ? { source: source as ErrorSource } : {}),
        ...(code && /^[a-z][a-z0-9_.-]{1,79}$/.test(code) ? { code } : {}),
        ...(category && /^[a-z][a-z0-9-]{1,39}$/.test(category) ? { category } : {}),
        limit: Number(parameters.get("limit")) || 100,
      }),
    ]);
    return json({ days, summary, reports });
  } catch {
    return problem(503, "error_reports_unavailable", "Error reports are temporarily unavailable. Check that migration 202611160001_error_reports.sql has run.");
  }
}
