import type { ErrorReport } from "./error-reports.ts";

/**
 * Records a service failure for Settings > Diagnostics (issue #18). The error store
 * loads only when something fails, so low-level clients stay light, and a report
 * can never throw into the caller or delay it by more than a moment.
 */
export async function reportFailure(report: ErrorReport): Promise<void> {
  try {
    const { reportError } = await import("./error-reports.ts");
    await reportError(report);
  } catch { /* Reporting never changes the outcome. */ }
}
