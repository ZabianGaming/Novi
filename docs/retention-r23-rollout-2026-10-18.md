# R23 retention rollout — 2026-10-18

Status: **both reviewed scopes enabled**. The owner explicitly selected
"Both operational cleanup and optional resume expiry" after being shown their
independent budgets, twice-daily cadence and Never default.

## Execution and boundaries

Reuse `activity.prune` and its existing 43,200-second UTC schedule buckets. One
pass calls operational cleanup once with `jobs`, `activity`, `events` and a
**100-total-row** budget including cascaded history/receipts. It calls resume
expiry once with a **100-position** budget; position-free marker writes are
additional. There is no drain loop, catch-up loop or automatic retry. Each scope
can be enabled separately. Busy/empty results finish that scope without retry;
an exception stops the task before starting any remaining scope.

The durable maintenance definition has **maxAttempts=1** so a timeout, process
loss or failure after an ambiguous response cannot automatically repeat a purge
in the same pass. Existing schedule idempotency deduplicates restarts/processes
within a UTC half-day bucket. An offline server runs the current bucket on its
next maintenance tick; it does not replay missed buckets. Existing idle recovery
sweeps may delay a due bucket by approximately 15 minutes. No extra task/poller
was added. Ordinary scheduled maxima are 200 operational rows and 200 resume
positions/day; owner-requested manual runs are separate, not scheduled retries.

Both `NOVI_RETENTION_EXECUTION_ENABLED` and `NOVI_RESUME_EXPIRY_ENABLED` are true
in this deployment's ignored `.env.local`. The running web process confirmed the
new behavior without a manual service restart. Owner-only database controls have
`novi-kella-dev` enabled for exactly `jobs`, `activity`, `events`, and the separate
resume singleton enabled. No credentials, new grants or schema changes were made.
Example environment defaults remain false for other deployments.

Approved 7/30/90-day operational rules remain unchanged. Playback-related jobs and
activity, technical playback sessions, acquisitions and catalog bridges remain
held/excluded. Catalog, sources, media, accounts, backups, completion, viewing
history and measured watch time are outside operational deletion. Resume expiry
only clears positions for deliberate finite account policies and keeps the
existing inactivity/active-session/unknown-evidence guards. Never is the default;
no user's preference was changed in this release.

## Fresh review, recovery and first pass

The owner preview at `2026-10-19T01:28:13.404895Z` (October 18 evening New York)
found **zero operational candidates and zero resume candidates** after the
separately authorized test polling cleanup. Inventory: 4,953 jobs/history each,
266 activity, zero events/receipts, 14 catalog bridge records, 17 technical sessions
and eight progress rows. There were zero finite accounts or expiry markers.
The reviewed two FK cascades and zero operational user triggers were unchanged.

Fresh private recovery files in `.novi/r23/` passed isolated PostgreSQL restores
with full payload checksums, FKs and constraints before enablement:

- `operational-recovery.json.gz`: 770,737 bytes; SHA-256
  `dd43a02bf2ead6b5e80fe86eb755790e63078e9344440a2072d479077997101b`.
  Includes 17 definitions, 4,953 jobs/history each and 266 activity records.
- `personal-recovery.json.gz`: owner single-statement snapshot of eight progress
  rows, one viewing-history row and two watch-coverage rows; zero preferences,
  epochs or audio positions. Auth UUID stubs in the drill are not an auth backup.

Exports are ignored, local and gzip-compressed, not encrypted or off-site backups.
The operational export is paged rather than transaction-consistent. Recovery
procedures/boundaries from R22 still apply. Refresh and verify the applicable
recovery scope before the first nonempty purge or any materially changed release;
these exports do not cover all future records.

`retention-r23-enable.sql` ran as owner, refusing changed/nonempty operational
candidates or newly finite accounts before changing controls. It calls no executor.
The first pass then ran through the **live application's authenticated task tick**
using a durable manual validation job, not a direct SQL deletion:
`a6878763-d761-49ea-be58-ff0e45a1d5cf`.

It completed with maxAttempts=1, operational status `completed`/totalDeleted=0,
and resume state `complete`/expired=0. No scheduled job was newly queued because
this half-day bucket had already completed before rollout. The next scheduled
UTC bucket is **2026-10-19 12:00** (08:00 America/New_York).

Afterward, full-payload comparisons proved all retained jobs/history, activity,
events/receipts and **all six personal tables** unchanged. Jobs/history now each
total 4,954 solely because the validation pass added its own job and history row.
Private evidence: `before-review.json`, both recovery verification files,
`first-pass.json`, `after-operational.json.gz`, `after-personal.json.gz`,
`preservation-proof.json` and `rollout-proof.png`.

## Validation, rollback and follow-up

All **964 tests pass**, including schedule bucket deduplication, one-attempt
failure behavior, independent controls, 100-row/position limits, full/busy/error
responses without retries, guarded owner enablement and existing preservation,
generation, RLS and competing-writer checks. Production build, TypeScript,
scoped ESLint and whitespace checks pass.

To stop future execution, the owner can atomically clear this server's
`novi_retention_controls.enabled_categories` and set the resume singleton false.
Also set both app flags false. Either database control blocks its adapter even
while an old process retains a true app flag. Disabling is not restoration;
any restore must follow R22's merge/replay/generation safeguards.

R24 remains separate: verify subsequent scheduled/repeat passes and failures,
data growth and the first nonempty batch's refreshed recovery coverage; perform
representative desktop/mobile playback and finite-policy expiry checks. Today's
zero-candidate pass does not prove a real user's expired position was deleted.
