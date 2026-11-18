# Scheduled maintenance (issue #28)

A reusable home for deferred database housekeeping. Each task declares what it
does and how often; one shared runner decides when it is due, prevents overlap,
records the outcome and retries failures. Settings › Maintenance › Scheduled
maintenance shows each task's schedule, last result and next run, with Run now
and an expandable Diagnostics section.

## Policy

**All future scheduled or repeatable maintenance uses this framework.** Do not
add a separate cron, scheduler, page-load or request-time cleanup, or
task-specific "last run" table. Implement a `MaintenanceTask` and list it in
`MAINTENANCE_TASKS` (see [Adding a task](#adding-a-task)). This applies to
deferred housekeeping: removing obsolete or superseded records, duplicate
cleanup, and pruning built-up data. Recorded in
[ADR 0002](../../architecture/decisions/0002-scheduled-maintenance.md).

Work that must run every few seconds or minutes to keep Novi operating
(acquisition ticks, session expiry, event dispatch) stays in the task framework
(`modules/tasks`) and [cloud maintenance](cloud-maintenance.md).

Every maintenance task must:

- run one bounded, idempotent batch per call and recheck eligibility in each batch;
- skip (change nothing) when its inputs are incomplete or failed;
- scope every read and write to the current server;
- ship any database change as a reviewed, manual migration;
- never run on a preview that shares the production database (the framework
  enforces this; do not add per-task overrides).

This is separate from the operational sweep in
[cloud maintenance](cloud-maintenance.md) (session expiry, event dispatch),
which stays disabled on hosted Workers.

## Rules

- **Window:** due tasks run between 03:00 and 06:00 America/New_York, following
  daylight saving time. A task is due at the window on the day its interval
  ends; a missed window catches up in the next one. Run now bypasses the window
  and schedule.
- **Durable state:** `novi_maintenance_tasks` in Supabase holds, per server and
  task, last start/finish/success, next due time, status, last result/error,
  consecutive failures, a batch cursor and the lease. Deployments and restarts
  do not reset the schedule.
- **Batches:** one invocation runs a bounded batch (at most `batchLimit` rows per
  table). When more remains the task is `partial` and continues on the next tick
  (in the window, or at any time for a Run now request). Batches are idempotent
  and recheck eligibility, so a retried or interrupted batch never repeats or
  widens destructive work.
- **Failures:** recorded with the error and the cursor kept; retried after 15
  minutes, doubling to at most 2 hours, inside the window. Never a full interval.
  The last error is also reported to Settings › Diagnostics (`maintenance.failed`).
- **Skipped:** when a task's conditions are not met (for example an empty TorBox
  listing) nothing is changed and it is looked at again in the next window.
- **Concurrency:** an atomic, expiring lease per task (`novi_claim_maintenance_task`);
  outcomes are fenced by the lease token (`novi_finish_maintenance_task`).

## Triggers

A lightweight periodic trigger only asks "is anything due?"; a 30-day task needs
no 30-day trigger.

| Deployment | Trigger | Enabled |
| --- | --- | --- |
| Local Novi | `maintenance.run-due` in the existing task framework, queued by the media worker's task tick every 15 minutes during the window | When Supabase is configured; set `NOVI_SCHEDULED_MAINTENANCE_ENABLED=false` to turn off |
| Production Worker `novi` | Cron Trigger `*/15 7-10 * * *` (UTC; covers 3–6 AM Eastern in EST and EDT) | `NOVI_SCHEDULED_MAINTENANCE_ENABLED=true` in the generated production profile, plus the production server/project pins |
| Preview Worker | none | Never, while it shares the production database; the identity check rejects enabling it |

Both hosted settings come from `build/cloud-profile.ts`, and
`scripts/cloud-artifact.mjs` checks them before every upload.

## Tasks

### Clean obsolete My Content records (`my-content.cleanup`)

Every 30 days. Removes saved runtimes, watch progress and names for videos no
longer in TorBox AirLock. It used to run on page loads (`pruneVideoDurations`,
gated by `novi_prune_custom_video_durations`). The protections are unchanged:

- it needs a complete, successful TorBox listing (the client refuses partial
  ones; any error fails the batch before anything is deleted);
- it never runs on an empty listing;
- names a collection still lists are kept;
- each batch re-lists TorBox, so a video that returns is kept.

Handover: on first sight, the task adopts the previous cleanup's last run
(`novi_custom_content_upkeep`), so the first deployment does not rerun early.
When a run completes it also stamps that row, so a deployment still using the
page-load cleanup waits another 30 days. The page-load cleanup stays in place
and steps aside only where scheduled maintenance is enabled **and** its migration
exists. Until then, or on the preview, behavior is exactly as before.

## Before merging to production

Apply `supabase/migrations/202611170002_scheduled_maintenance.sql` manually
(after 202611140003, 202611150001 and 202611150002). It is additive: one table and
six functions; the existing cleanup function is unchanged. Without it,
production keeps the page-load cleanup, Settings shows the migration name, and
each window cron tick reports a storage error.

## Adding a task

1. Implement `MaintenanceTask` (`modules/maintenance/tasks.ts`): key, name,
   description, conditions, `intervalDays`, `batchLimit`, `leaseSeconds` and
   `run()`, which performs one bounded, idempotent batch and returns `done`,
   `more` (with a cursor) or `skipped` (with a reason). Throw on failure.
2. Add it to `MAINTENANCE_TASKS`. Supply `previousSuccess()` only when replacing
   an existing schedule.
3. Recheck eligibility inside each batch, scope every change to the server, and
   add any database function through a reviewed, manual migration.

Candidates: retiring superseded automatic link grabs/stores (issue #28 Task 2),
which must preserve manual alternatives, shared sources still serving other
titles/episodes, and TorBox downloads/AirLock protection.
