# Data retention and viewing history

Recorded: 2026-10-18; updated October 19. Status: R01-R25 complete for the reviewed scopes and statistics presentation. Optional resume expiry runs as the nightly hosted maintenance task `resume-positions.expire` (issue #42); Never remains the account default and expiry applies only to accounts that chose a finite period. Hosted operational cleanup (`activity.prune`) is currently disabled. See [R23 rollout](../archive/retention/retention-r23-rollout-2026-10-18.md), [R24 verification](../archive/retention/retention-r24-verification-2026-10-18.md) and [R25 statistics](watch-statistics.md). Retain fresh recovery/impact review before the first nonempty purge.

Use this document as the checklist for the Supabase retention work. It records
the owner's decisions and distinguishes them from proposed durations and design
choices that still need review. This document does not enable deletion, apply
migrations, or authorize a historical purge. Cloud hosting and worker migration
remain separate work.

Use [Retention implementation plan](../archive/retention/retention-implementation-plan.md) to select
small numbered tasks, check prerequisites, bundle work to suit the available
token budget, and record completion/deployment evidence. The rules in this file
remain authoritative. The [R01-R03 audit and decisions](../archive/retention/retention-audit-and-decisions.md)
record the deployed activity hold and owner-approved operational periods.
See [R04 viewing decisions](viewing-policy-decisions.md) and the
[R05-R10 preview and execution contract](retention-preview.md) for completed tasks,
the acquisition dependency hold and original execution scope.
See [R11-R13 durable viewing history](durable-viewing-history.md) for the separate
ledger, supported recording paths, offline behavior and history pagination.
See [R14-R17 measured watch time](measured-watch-time.md) for compact interval
storage, actual playback observations, overlap deduplication and dated totals.
The owner confirmed R11-R13 cross-device playback; live measurement checks remain.
See [R18-R21 resume preferences and expiry](resume-expiry.md) for the Never
default, account setting, bounded executor and position-free device fencing.
The [R22 release review](../archive/retention/retention-release-review-2026-10-18.md) records fresh
zero-candidate previews, protection/cascade checks and verified scoped recovery
exports. It proposes separate operational/resume rollout scopes; it enables none.

## Goals

- Keep short-lived operational data from consuming the database indefinitely.
- Keep failure evidence longer than ordinary successful or informational records.
- Preserve meaningful long-term viewing history and accurate per-user watch time.
- Let users control how long their resume positions remain relevant.
- Run bounded cleanup twice daily, without reintroducing frequent idle jobs.
- Review actual deletion candidates and relationships before deleting old data.

## Agreed viewing-data rules

### Resume positions and Continue Watching

- Provide an account-scoped expiry preference for Continue Watching/resume data.
  The owner selected permanent retention (Never) by default, with an option to
  change it. Offer finite choices and custom days as recorded in R04. Six weeks
  is an optional duration, not the default.
- Measure inactivity from the last actual viewing activity for that item.
  Opening a page, background synchronization, or viewing metadata must not extend
  its lifetime. Resuming actual playback refreshes the inactivity period.
- Once the selected period elapses, delete the saved resume position and remove
  the item from Continue Watching. Merely hiding it is insufficient.
- Reopening an unfinished item after expiry starts from the beginning. Do not
  reconstruct its resume position from viewing history or technical logs.
- Expiry does not erase the fact that the user watched some of the item, change
  an unfinished title to completed, or subtract previously accumulated watch time.
- Apply the preference consistently across devices. Prevent old browser caches,
  offline progress uploads, or late requests from resurrecting expired progress.
  The synchronization/versioning mechanism must be designed and tested.
- Verify deletion of resume-bearing data in the authoritative store and handling
  of its device copies. Long-term history/statistics must not become a hidden
  indefinite copy of the resume position.

### Long-term viewing history

- Preserve what each user watched, when they watched it, and its completion status.
- Preserve repeat viewings rather than overwriting every viewing with the latest
  progress snapshot. Partial viewing remains useful history after resume expiry.
- Keep compact viewing records independently of operational sessions/events.
  Routine cleanup must not delete this history.
- Retain dates and attributable watch-time contributions sufficient for a user's
  viewing timeline and metrics showing when they watched the most content.
  A lifetime total alone is insufficient.
- Keep account ownership and isolation. Routine retention must not interfere with
  separate user-requested deletion or account deletion behavior.

### Actual watch time

- Count elapsed time actually spent playing content, including time spent
  rewatching sections or watching the same title again.
- Exclude pauses, buffering/stalls, seeking, and time when playback has stopped.
- A forward seek does not count the skipped content. Resuming at minute 40 does
  not add 40 minutes to watch time. Marking a title watched is not evidence that
  its full runtime was actually watched.
- Preserve per-item/per-viewing contributions and viewing dates as well as
  per-user totals, independently of resume expiry and technical log retention.
- Make updates idempotent across duplicate heartbeats, retries, reconnects, and
  cross-device handoffs. Handle stale/out-of-order updates without regressing
  progress or losing legitimate offline viewing contributions. Bound unobserved
  gaps; do not count an abandoned session as continuously playing.
- R04: use real elapsed time regardless of playback speed; count simultaneous
  intervals once for account totals. Store UTC instants and group/display in the
  user's saved time zone, initially America/New_York. See R04 for per-title
  attribution and offline rules; collector interval validation remains R15/R16.
- Do not manufacture historical watch time from existing resume positions,
  completion flags, media runtime, or session start/end timestamps. Identify any
  older activity that cannot be measured reliably as unknown.

## Current implementation baseline

Verified from source during this discussion:

- Supabase progress is keyed by account and movie/episode, storing the latest
  progress, watched status, and watched timestamp. It is not a complete ledger of
  repeat viewings or an accurate cumulative watch-time store.
- Latest-progress reads and browser resume snapshots still use a 500-record limit.
  R11-R13 now provide an independent durable history ledger with keyset pagination;
  that old cache limit does not cap history. Old snapshots were not imported as
  repeat viewings or measured watch time.
- Activity records retain the existing 90-day cutoff regardless of severity,
  twice daily. R02 now excludes playback/transcode/session evidence and protected
  or unknown task associations from that cleanup.
- Jobs/history, events/receipts, playback sessions, and acquisition records have
  no automatic age-based deletion under the current application code.
- A session can be marked expired after 90 seconds without a heartbeat when
  maintenance next checks it. This is a lifecycle transition, not row deletion.
- Existing backup retention keeps the latest ten backups per worker storage
  location. Backup metadata and backup contents are outside this cleanup phase.

Source anchors: `modules/tasks/cloud-executors.ts`,
`modules/observability/activity-repository.ts`,
`modules/accounts/personal-data-cloud.ts`, `modules/playback/progress-record.ts`,
`modules/playback/progress-policy.ts`, `app/playback-history.ts`, and the
personal-data, job, event, playback, and acquisition Supabase migrations.
Recheck source and deployed behavior before execution; this baseline can change.

## Operational retention decisions and deferred proposals

R03: the owner approved the operational 7/30/90-day periods on 2026-10-18. They
are decisions for implementation, not deployed rules or approval of a purge.
Playback-session periods remain deferred proposals. See the audit/decision record
for age-anchor gaps and failure/reference exceptions; a read-only impact preview
and release review are still required before enabling new deletion policies.
R06-R09 evaluate operational eligibility. Acquisitions remain protected by unproven
asset/backfill dependencies. The R10 jobs/activity/events executor is disabled;
catalog bridges and playback sessions remain unevaluated/protected.

| Record category | Current automatic retention | Proposed retention and age anchor |
| --- | --- | --- |
| Successful jobs with no failed attempts, plus their history | None | 7 days after terminal completion |
| Failed, cancelled, or dead-letter jobs and history | None | 90 days after becoming terminal |
| Jobs that failed before eventually succeeding | None | 90 days after final completion; preserve all attempt history |
| Informational/debug activity | 90 days | 7 days after creation |
| Warning activity | 90 days | 30 days after creation |
| Error activity | 90 days | 90 days after creation, unchanged |
| Delivered events and consumer receipts | None | 7 days after publication, only after required delivery is acknowledged |
| Dead-letter events and their receipts | None | 90 days after terminal failure |
| Normally stopped, completed, or expired technical playback sessions | None | Proposed 14 days after ending, deferred pending the viewing-data prerequisite below |
| Failed technical playback sessions | None | Proposed 90 days after ending, deferred pending the same prerequisite |
| Successfully completed acquisition queue records | None | 30 days after database-observed `terminal_at`, with asset/backfill/catalog/source independence proven; currently held |
| Failed acquisition queue records | None | 90 days after database-observed `terminal_at`, only when recovery and asset/backfill dependencies are ruled out; currently held |

The resume-expiry preference is separate from this table. A technical session's
14-day lifetime must not truncate an unexpired resume record or long-term history.
If a proposed age anchor is not reliably stored today, define it before cleanup;
do not substitute an unrelated timestamp without review.

## Protection and rollout rules

- Exclude playback sessions and playback-related events/activity from the first
  purge until durable viewing history and watch-time preservation are implemented
  and verified. R02 implemented this additional hold on the existing generic
  activity-pruning path in migration 016 and its local equivalent. New playback
  cleanup categories must preserve it until their release prerequisites pass.
- Keep ordinary activity on its existing 90-day policy until the selected new
  retention category has passed implementation, preview and release review.
- Never delete pending, queued, running, retrying, leased, or otherwise referenced
  work. Preserve delayed retries and recoverable acquisition failures, including
  special filesystem-retry cases.
- Protect active playback sessions and unpublished events eligible for delivery.
  Do not remove receipts needed for retry deduplication or active consumers.
- Protect accounts, devices, settings, catalog/source records, metadata, playlists,
  favorites/watchlists, and the viewing data described above from operational
  cleanup. Resume deletion must follow the user's separate expiry preference.
- Inspect foreign keys, cascades, identifiers, idempotency keys, and references
  before deletion. A parent record's age alone does not prove deletion is safe.
- Keep useful failure context when it is linked to an otherwise successful record;
  successful retries must not shorten the failure evidence to seven days.
- Use server/account scoping and existing access controls. Retention must not
  expose one user's history to another or allow browser-driven arbitrary purges.
- Do not put signed media URLs, credentials, or unnecessary technical payloads in
  long-term viewing records.
- Keep local worker files, caches, media, browser offline content, and backups
  outside this database purge. Device resume synchronization is addressed only
  as required to enforce the user's resume-expiry preference.

## Completion checklist

- [x] Inventory each table/category, its timestamps, relationships and existing
  cleanup paths; confirm where each viewing field is authoritative.
- [x] Record owner-approved operational durations, age anchors and protected
  exceptions; retain unresolved implementation gaps for R06/R08/R09.
- [x] Protect playback evidence in the existing activity-pruning path (R02).
- [x] Finalize resume preference defaults/options (R04).
- [x] Define history, actual-watch-time accounting, and date-bucketing semantics.
- [x] Implement and automatically verify durable viewing records/statistics and
  explicit unknown historical time (R11-R17). Live measurement/release review
  remains required before releasing the playback-data hold.
- [x] Implement resume expiry and cross-device/offline stale-update protection;
  keep execution disabled until R22/R23 review and approval.
- [x] Make full long-term history accessible without the current 500-record ceiling
  silently hiding older records.
- [x] Produce and present the R22 read-only preview by category, with protected
  counts, eligible age ranges, failure exceptions and cascades. R23 still requires
  explicit approval before deletion.
- [ ] Test cutoff boundaries, prior failures followed by success, delayed retries,
  active leases, concurrent updates, account isolation, and repeated cleanup runs.
- [x] Test that resume expiry removes the position while preserving partial/complete
  history, repeat viewings, dates, and unchanged accumulated watch time.
- [x] Test that pauses/buffering/seeks add no watch time; rewatches do; duplicate
  updates and handoffs do not inflate totals.
- [x] Confirm a recovery path for the R22 operational/resume scopes with private
  exports and isolated full-payload/constraint restore rehearsals.
- [ ] Apply any historical purge only after fresh preview/recovery coverage and
  explicit R23 approval. R22 found no current candidates to purge.
- [ ] Enable bounded twice-daily cleanup with safe failure reporting, short-lived
  execution summaries, and no frequent empty jobs or recursive logging growth.
- [ ] Validate hosted behavior and representative cross-device playback; compare
  data growth and user-visible history/progress before and after cleanup.
- [ ] Record migrations, tests, deployment state and remaining work in this file
  and the changelog. Leave unfinished checklist items visibly outstanding.
