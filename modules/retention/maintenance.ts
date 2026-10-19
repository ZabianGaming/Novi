import { runRetentionBatch } from "./execution.ts";
import { runResumeExpiry } from "./resume-expiry.ts";

/** One call per independently enabled scope. Never drain, retry or catch up here.
 * The existing twice-daily activity.prune job has one attempt, including failures
 * after an ambiguous response. Database controls independently gate both calls. */
export async function runRetentionMaintenance() {
  const operationalEnabled = process.env.NOVI_RETENTION_EXECUTION_ENABLED === "true";
  const resumeEnabled = process.env.NOVI_RESUME_EXPIRY_ENABLED === "true";
  if (!operationalEnabled && !resumeEnabled) return null;
  const operational = operationalEnabled ? await runRetentionBatch(["jobs", "activity", "events"], 100) : null;
  const resume = resumeEnabled ? await runResumeExpiry(100) : null;
  return { operational, resume };
}
