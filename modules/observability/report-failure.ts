import type { ErrorReport } from "./error-reports.ts";
import { currentRequestLifetime } from "./request-lifetime.ts";

/**
 * Records a service failure for Settings > Diagnostics (issue #18). The error store
 * loads only when something fails, so low-level clients stay light, and a report
 * can never throw into the caller. In a Worker request the report is written in the
 * background (`ctx.waitUntil`), so a failing request is not slowed by it; elsewhere
 * the caller waits at most 1.5 seconds.
 */
export async function reportFailure(report: ErrorReport): Promise<void> {
  const write = (async () => {
    try {
      const { reportError } = await import("./error-reports.ts");
      await reportError(report);
    } catch { /* Reporting never changes the outcome. */ }
  })();
  const lifetime = currentRequestLifetime();
  if (lifetime) {
    try { lifetime.waitUntil(write); return; } catch { /* Fall back to waiting. */ }
  }
  await write;
}
