# Retention audit and operational decisions (R01-R03)

Date: 2026-10-18. Scope: inventory, protective activity hold, and policy decisions.
No historical purge or shorter retention periods are enabled by this delivery.
See the [requirements](../../personal-data/data-retention-and-viewing-history.md) and
[task plan](retention-implementation-plan.md) for the remaining work.

## R01: audited storage and relationships

| Data / authoritative tables | Available age anchors | Existing cleanup / dependencies |
| --- | --- | --- |
| Jobs: `novi_job_runs` | `created_at`, `updated_at`, `attempt_started_at`, `completed_at`, lease/heartbeat/deadline timestamps | No age-based cleanup. Only terminal `completed_at` is a suitable final-completion anchor. Preserve queued/running/retry work, claims, delayed retries and relevant descendants. |
| Attempts: `novi_task_history` | `started_at`, `ended_at`, `created_at` | FK to job with **ON DELETE CASCADE**. Evaluate all attempts before deleting the job; a successful final state can conceal earlier retry/failure evidence. Do not prune individual attempts independently of the parent policy. |
| Events: `novi_event_outbox` | `created_at`, `published_at`, `dead_lettered_at`, `next_attempt_at`, `lease_until` | No age-based cleanup. Pending/leased/retrying events remain protected. Event IDs and stream positions are used by delivery, deduplication and client replay. Publication alone must not replace acknowledgment/reference checks. |
| Receipts: `novi_event_consumers` | `processed_at` | FK to outbox event with **ON DELETE CASCADE**. Receipts prevent duplicate consumer effects; remove only with an eligible event after dependency checks. |
| Catalog bridge: `novi_catalog_events` | `created_at`, `delivered_at` | No cleanup. `delivered_at` means transferred to the outbox, not that all consumers finished. IDs are reused across bridge/outbox. No independent bridge expiry period is approved; R08 must resolve safe paired handling. |
| Technical sessions: `novi_playback_sessions` | `created_at`, `updated_at`, `last_heartbeat_at`, `ended_at` | No row expiry. Lifecycle marks stale sessions expired after 90 seconds without heartbeat when checked. Terminal state requires `ended_at`. Outgoing FKs reference device, catalog and source identities; no incoming cloud FK was found in this audit. All playback data remains held for future history/statistics work. |
| Acquisitions: `novi_acquisition_queue`, kinds `acquisitions` / `audiobook_acquisitions` | JSON `created_at`, `updated_at`; video attempts and `next_attempt_at` | No age-based cleanup or dedicated completion timestamp. Stored state is `stored`; failures can still be recoverable. No FK to catalog/source, but logical IDs/provider keys, local worker asset identities and request status paths must be checked before deletion. R09 must establish reliable completion age. |
| Queue coordination: `novi_acquisition_queue_leases` | `expires_at` | Existing token-matched lease release removes coordination rows. This is not historical retention; do not apply a log-age policy to active leases. |
| Activity/diagnostics: `novi_activity_records` | `created_at` | Existing application cutoff is 90 days, twice daily, for all severities. `session_id` and `task_run_id` are logical references without FKs. R02 narrows this cleanup with a playback hold. |
| Personal viewing state: `novi_playback_progress`, audiobook progress and account-owned personal tables | Latest watched/progress timestamps | Separate from technical sessions. Account deletion cascades personal records by design; operational cleanup must not delete accounts or personal data. Current progress is a latest snapshot, not a repeat-viewing/time ledger. |
| Backups: `novi_backup_metadata` plus worker payloads | Creation/verification timestamps and storage identity | Existing backup service keeps ten per worker storage location. Out of scope; local backups are not proof of Supabase recovery coverage. |

Schema facts were verified against migrations 002-011 and personal-data schemas.
Hosted read-only inspection confirmed five relevant FKs: attempt-to-job and
receipt-to-event cascades, plus the three outgoing session relationships. It
found zero non-internal triggers on the audited operational tables and no
`pg_cron` extension. This describes these tables and known application cleanup,
not every platform-internal service or a deployment-wide backup audit.

Important logical relationships that database cascades do not protect:

- `novi_job_runs.parent_run_id` and activity task/session references are not FKs.
  Deleting a parent or referenced job can discard context even without a cascade.
- Existing enqueue idempotency keys and event IDs prevent replayed requests from
  repeating work. R06/R08 must define safe deduplication/replay boundaries before
  shortening their lifetime; age alone is insufficient.
- Playback activity producers include client/delivery diagnostics, source
  selection and server failures, plus playback/transcode domain events. Some
  records intentionally have no session ID. Category, event type and task context
  must also be considered.
- Audiobook `failed` rows with `EXDEV:` details are automatically retryable.
  Video retry backoff can have a future `next_attempt_at`; do not classify these
  as expired failures based only on age or lack of recent user activity.
- New previews must hold records with missing, invalid or non-finite age anchors,
  ambiguous references or unproven catalog/source independence. No creation-time
  fallback is approved for successful acquisitions missing completion time.
- Viewing history reads currently cap at 500 records. No complete repeat-viewing
  or actual-watch-time store exists yet. R11-R17 must preserve useful information
  before any technical playback records can be released from their hold.

## R02: activity playback hold

Migration `202610180016_activity_playback_hold.sql` replaces the existing prune
function with strictly narrower eligibility; it invokes no cleanup. SQLite-mode
cleanup uses the same protection. Protected records include:

- Any non-null session association, even if its session is no longer present.
- Categories or event types beginning with `playback` or `transcode`, ignoring
  leading/trailing whitespace and case. This includes evidence without a session.
- Task-linked records whose same-server job is a playback/transcode task.
- Unknown task associations, including references found only on a different
  server. They are held conservatively rather than guessed to be unrelated.

Known ordinary task activity and unassociated ordinary activity keep the existing
90-day cutoff and twice-daily schedule. Severity-specific 7/30/90 periods are
**not implemented** here. Ordinary errors still receive the existing 90 days.
The hold has no age-based automatic release. Future R06/R07 must account for
logical job references and this hold before pruning linked parents/evidence.
Future R10/R22-R24 work must explicitly review any release of playback protection.

Verification: 26 focused PostgreSQL/SQLite, event and diagnostic tests pass.
They cover all current playback categories, event-only evidence, transcodes,
session/task references, unknown/cross-server references, ordinary severities,
exact-cutoff/recent records, repeated cleanup, invalid hosted cutoffs and role
denial. TypeScript and scoped lint pass. Hosted installation/build evidence is
recorded in the task ledger after verification. No live prune function was called.

## R03: owner-approved operational policy

The owner selected **"Use these periods"** on 2026-10-18 in response to the
explicit R03 policy question. These durations are decided for implementation;
approval of durations does not approve live deletion or a historical purge.

| Category | Approved duration | Age anchor / mandatory exception |
| --- | --- | --- |
| Successful jobs, no failed attempts | 7 days | Final `completed_at`; retain attempt history with the job. |
| Failed, cancelled or dead-letter jobs | 90 days | Terminal `completed_at`; hold missing terminal anchors and all nonterminal work. |
| Jobs that failed and later succeeded | 90 days | Final `completed_at`; preserve prior attempts and linked failure context. |
| Info/debug activity | 7 days | `created_at`, subject to playback/failure/reference holds. |
| Warning activity | 30 days | `created_at`, subject to the same holds. |
| Error activity | 90 days | `created_at`, subject to the same holds. |
| Delivered events and receipts | 7 days | Outbox `published_at`, only after required acknowledgment/replay/reference checks; receipts follow the event. |
| Dead-letter events and receipts | 90 days | `dead_lettered_at`; playback hold and reference checks still apply. |
| Completed acquisitions | 30 days | Proven terminal completion time, to be established in R09; confirm resulting catalog/source/asset preservation. |
| Terminal failed acquisitions | 90 days | Last `updated_at`, only after ruling out automatic retry/recovery and required references. |

When ordinary activity is also needed as evidence for a failed/recovered job,
do not let its shorter severity period undercut the job's failure-evidence
retention. R06/R07 must define and test the relationship before enabling cleanup;
ambiguous evidence stays held.

Still deferred, not enabled or finalized by R03:

- Technical playback sessions: proposed 14 days for normal endings and 90 days
  for failures, measured from `ended_at`. History/watch-time preservation is a
  prerequisite; playback events/activity remain held in the meantime.
- Continue Watching/resume expiry and measurement implementation: R11-R21.
  [R04 decisions](../../personal-data/viewing-policy-decisions.md) now select permanent retention by
  default, optional expiry, overlap-once accounting and UTC/saved-zone dates.
- Catalog-bridge handling, deduplication/replay boundaries and missing acquisition
  completion timestamps: R06/R08/R09. Do not silently choose an unsafe fallback.
- Live eligibility counts, bounded execution, recovery readiness, enablement and
  historical purge: R05-R10 and R22-R24. Nothing in this decision bypasses review.

R05 now provides the [shared read-only inventory](../../personal-data/retention-preview.md), with
all rows protected and eligibility explicitly unknown until R06-R09.

Subsequent R06-R10 delivery is recorded in that contract: operational previews
are implemented, database-observed acquisition `terminal_at` replaces the missing
completion/JSON-update anchors conservatively, and all acquisitions remain held
for unresolved asset/backfill dependencies. The jobs/activity/events executor is
installed with both controls disabled; no live purge or shorter cutoff is enabled.
