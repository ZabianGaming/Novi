import type { MaintenanceTask } from "./tasks.ts";
import { maintenanceConnection } from "./store.ts";
import { expireResumePositions, RESUME_EXPIRY_MAX_BATCH, type ResumeExpiryResult } from "../retention/resume-expiry.ts";
import type { ErrorReport } from "../observability/error-reports.ts";

/**
 * Removes resume positions ("Continue watching" progress) for titles nobody has
 * watched within the period the account owner chose (issue #42).
 *
 * Expiry is opt-in per account. "Never expire" is the default, and a position
 * is removed only when its owner picked a finite period under Account › Keep
 * resume positions. Accounts on Never, and accounts that never saved a choice,
 * keep every position. Viewing history, completion and watch time are kept.
 *
 * Server-scoping exception: maintenance tasks normally touch one Novi server's
 * data, but resume positions belong to user accounts, so the RPC works across
 * accounts and takes no server ID. That is safe because only the production
 * Worker runs scheduled maintenance; this task's schedule state is still stored
 * per server.
 *
 * One bounded batch a night. A full batch means more positions are waiting; it
 * is flagged as a backlog and reported to Settings › Diagnostics instead of
 * being drained automatically.
 */
export const RESUME_EXPIRY_BACKLOG_CODE = "maintenance.resume_expiry_backlog";

export interface ResumeExpirySources {
  expire(limit: number, signal: AbortSignal): Promise<ResumeExpiryResult>;
  report(report: ErrorReport): Promise<void>;
}

export const defaultResumeExpirySources: ResumeExpirySources = {
  expire: (limit, signal) => expireResumePositions(maintenanceConnection().client, limit, signal),
  async report(report) { await (await import("../observability/report-failure.ts")).reportFailure(report); },
};

export function createResumeExpiryTask(sources: ResumeExpirySources = defaultResumeExpirySources): MaintenanceTask {
  const key = "resume-positions.expire";
  return {
    key,
    name: "Expire old resume positions",
    description: "Clears Continue Watching progress for titles not watched within the period an account chose.",
    conditions: "Only accounts that chose a finite \"Keep resume positions\" period; Never is the default. Skips titles with recent playback or an active session, and titles without reliable viewing activity. Keeps viewing history, completion and watch time. Needs the owner's database control turned on.",
    intervalDays: 1,
    batchLimit: RESUME_EXPIRY_MAX_BATCH,
    leaseSeconds: 60,
    async run({ signal, limit }) {
      const batch = Math.min(Math.max(Math.trunc(limit), 1), RESUME_EXPIRY_MAX_BATCH);
      const result = await sources.expire(batch, signal);
      if (result.state === "disabled") return { outcome: "skipped", result: { expired: 0 }, reason: "Resume expiry is turned off in the database." };
      if (result.state === "busy") return { outcome: "skipped", result: { expired: 0 }, reason: "Playback was saving progress; retried in the next window." };
      const backlog = result.expired >= batch;
      if (backlog) await sources.report({
        code: RESUME_EXPIRY_BACKLOG_CODE, category: "jobs", severity: "warning", source: "server", subject: key,
        message: `More old resume positions are waiting than one nightly batch of ${batch} clears.`,
      });
      return { outcome: "done", result: { expired: result.expired, backlog } };
    },
  };
}

export const resumeExpiryTask = createResumeExpiryTask();
