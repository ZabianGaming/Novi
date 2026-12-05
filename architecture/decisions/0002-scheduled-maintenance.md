# ADR 0002: One framework for scheduled maintenance

Status: Accepted (2026-11-17, issue #28)

Repeatable housekeeping (cleaning obsolete records, retiring superseded data,
pruning built-up rows) used to be built one task at a time: the My Content cleanup
ran on page loads behind its own 30-day database gate. Each new task would have
needed its own trigger, schedule, overlap protection and failure handling.

Every scheduled maintenance task now uses `modules/maintenance`. A task declares
its interval, batch limit, conditions and one bounded, idempotent batch. The shared
runner owns the rest: durable per-server state in Supabase (`novi_maintenance_tasks`),
the 03:00–06:00 America/New_York window, missed-window catch-up, leases, batch
continuation, retries, failure reporting, Run now and the Settings view. Existing
triggers drive it: the production Worker's single window Cron Trigger (the local
task framework's `maintenance.run-due` trigger was removed with local mode). Previews never run it while they
share the production database.

Consequences:

- New housekeeping must be a `MaintenanceTask`, not a new cron, page-load or
  request-time cleanup, separate scheduler or task-specific timestamp table.
- Tasks recheck eligibility within each batch and never act on incomplete
  provider data. Database changes go through reviewed, manual migrations.
- Replacing an existing schedule adopts its last success (`previousSuccess`) and
  keeps the old path only as a fallback until the migration is applied.
- Operational work that must run every few seconds or minutes (acquisition ticks,
  session expiry, event dispatch) stays in the task framework (`modules/tasks`).
  This framework is for deferred, interval-based housekeeping.

See [scheduled maintenance](../../docs/operations/scheduled-maintenance.md).
