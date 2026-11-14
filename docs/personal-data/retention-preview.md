# R05-R10: retention preview and disabled execution

R23 status: the owner subsequently enabled both reviewed scopes through existing
twice-daily bounded maintenance. See [current rollout](../archive/retention/retention-r23-rollout-2026-10-18.md).
The disabled controls described below record the original R05-R10 delivery.

Updated: 2026-10-18. Operational previews cover jobs/history, activity,
events/receipts and acquisitions. Acquisition dependency uncertainty is an
explicit hold, not approval to delete. Catalog bridge records and playback
sessions remain unevaluated/protected. The R10 executor is installed but disabled.

`GET /api/v1/admin/retention/preview` requires a signed-in owner or administrator.
It rejects query parameters, derives the server scope from deployment
configuration and returns `Cache-Control: private, no-store`. Anonymous callers
receive 401; members receive 403 before any inventory fetch. No mutation handlers
are exported. Missing configuration, unavailable storage and malformed inventory
return a sanitized 503 without a local-data fallback.

The current report is version 3 with `mode: partial_eligibility_preview` and
`canDelete: false`. R05's original version 1 inventory builder/RPC remain available
as internal primitives, not an alternate deletion route.
It includes jobs, task history, activity, events, receipts, catalog bridge events,
playback sessions and acquisitions, each measured in rows:

| Field | Meaning in this delivery |
| --- | --- |
| `totalCount` | Exact count in the configured server scope, at the database snapshot. |
| `eligibleCount` | Evaluated candidate count for operational categories; `null` for unevaluated categories. Candidates are not approved for deletion. |
| `protectedCount` | All unevaluated rows, or evaluated rows that fail any required eligibility check. |
| `protectionReasons` | One exclusive primary reason per protected row. Counts sum to the protected count; higher-priority holds can conceal additional reasons. |
| `observedRange` | Earliest/latest creation time (receipt processing time for receipts), with invalid timestamp count. This is inventory context, not a deletion age anchor. |
| `policyCutoffs` | Approved operational or explicitly deferred proposed periods, their intended anchors and strict older-than cutoff timestamps. These do not imply row eligibility. |
| `eligibleAgeRange` | Earliest/latest eligible anchor: job completion, activity creation, event publication/dead-letter time, or observed acquisition terminal time. Null endpoints when there are no candidates. |

History/receipt policies name parent age anchors. Acquisitions now use a
database-observed `terminal_at`; legacy null anchors stay protected. Playback proposals remain deferred; catalog
bridge events have no approved independent policy. No record contents, titles,
queries, payloads, resume positions or watch history are returned.

Migration `202610180017_retention_inventory.sql` adds a stable, invoker-security
aggregate RPC. Only the existing service role can execute it; browser roles are
denied, and no table access is expanded. All eight counts/ranges share one SQL
statement snapshot. The application applies a ten-second request timeout. There
is no scheduler, idle polling or persistent preview output.

## R05 verification at delivery

- 19 focused tests pass across retention preview and cloud activity. Actual
  PostgreSQL fixtures verify server isolation, repeat migration application,
  nonfinite timestamps, no content disclosure, unchanged rows and execution in
  a read-only transaction. API tests cover authorization, scope rejection,
  caching, storage failure redaction and absent mutation handlers.
- TypeScript, scoped lint and production build pass.
- Migration 017 is installed in the hosted project. Stable/invoker metadata and
  service-only execution were verified. A real configured-server RPC returned
  22,308 jobs, 22,190 history rows, 128 activity rows, 14 catalog bridge events
  and 13 playback sessions; other categories were empty. All were protected,
  with unknown eligibility and no invalid inventory timestamps. Counts are a
  point-in-time observation, not a retention-impact preview or deletion approval.

Existing 90-day activity cleanup with the R02 playback hold is unchanged. R22
still requires a fresh category-specific impact preview before any new rollout.

## R06/R07 eligibility

Migration `202610180018_retention_jobs_activity_preview.sql` adds the current
`novi_retention_preview` aggregate RPC. It uses stable, invoker-security SQL and
the existing service role; browser execution is denied. Counts, classifications,
ranges and `asOf` share a database snapshot/time. No row identifiers or contents
are returned. The application validates complete categories, counts, reason codes,
reason sums and eligible ranges; missing/malformed eligibility fails closed.

### Jobs and attempt history

- Successful jobs with no failure evidence use seven days after final completion.
  Terminal failed/cancelled/dead-letter jobs and recovered jobs use 90 days.
  Multiple attempts, any non-success/error-coded history, final error codes and
  known partial-failure result fields (`failed`, `failures`,
  `catalogBridgeUnavailable`, `lost`) trigger the longer window.
- Hold playback/transcode jobs and jobs with playback-related attempts/activity.
  Hold nonterminal work, remaining claims/leases, missing/nonfinite/future or
  inconsistent completion anchors and incomplete/mismatched attempt evidence.
  A final matching attempt must exist. All history follows the parent's decision
  and final completion anchor; individual earlier attempts never age out alone.
- Hold any parent/child relationship, including terminal descendants and cycles.
  Hold jobs referenced by activity, outbox or catalog bridge events. Event links
  include task-run aggregate IDs, correlation IDs and known payload run IDs.
  Publication alone does not release references; event eligibility remains R08.
- Idempotency keys suppress re-execution as long as their job exists. Only known
  producer formats can become candidates: registered-task `manual:<UUID-v4>`,
  expired `schedule:<task>:<bucket>` and `acquisition-tick`'s expired `tick-<bucket>`.
  Scheduled buckets require a recognized persisted interval, a bucket start no
  later than completion and a bucket end strictly before now. Tick buckets use
  15 seconds. Completion must independently pass the full seven/90-day period.
  Custom/malformed keys, unknown intervals/definitions and nonempty job payloads
  stay protected. This does not create a permanent deduplication tombstone or
  change enqueue behavior; replay beyond these windows is not promised after a
  separately approved future purge. R10/R22 must recheck current producers.
- Jobs with activity references remain protected even when the activity is a
  candidate. Future execution should remove independently eligible activity
  first, then reassess jobs, avoiding orphaned activity or a mutual dependency.

### Activity

- Debug/info use seven days, warnings 30, errors 90, from creation; exact-cutoff
  and newer records remain protected. Future/invalid anchors stay held.
- Preserve the R02 session/category/event-type/task playback hold, including
  case/whitespace variants and missing or cross-server-only task references.
- Hold activity linked to nonterminal jobs or incomplete job evidence. For failed
  or recovered jobs, retain linked activity until 90 days after final completion,
  even if its own severity window has elapsed. Both windows must pass.
- Activity linked to an old ordinary job may become a candidate independently;
  the job itself stays held while that reference exists.

## R06/R07 verification and hosted observation

28 focused tests pass, including real PostgreSQL read-only execution, strict
cutoffs, success/failure/recovery/partial failures, leases/retries, missing attempt
evidence, replay formats, reference holds, severity rules, failure-context holds,
playback variants, server isolation, permissions and malformed aggregate handling.
TypeScript, scoped lint and production build pass. Anonymous live API access
remains denied with a non-cacheable 401 response.

Migration 018 is installed and its stable/invoker/service-only properties were
verified. A hosted read-only observation at `2026-10-18T19:36:09.064Z` returned:

| Category | Total | Candidates | Protected / primary reasons |
| --- | ---: | ---: | --- |
| Jobs | 22,308 | 0 | 18,486 within period; 3,701 playback hold; 121 nonterminal |
| Attempt history | 22,190 | 0 | 18,486 within parent period; 3,701 playback hold; 3 nonterminal parent |
| Activity | 128 | 0 | 128 playback hold |

Other categories remained unevaluated/protected. The request took approximately
1.6 seconds including network/client setup; this is a single observation, not a
load-test guarantee. No rows were deleted, no prune function was called and no
schedule was added. Existing 90-day activity cleanup with R02's hold remains
unchanged; the new failure/severity rules here describe preview eligibility only.

## R08: event and receipt policy

Migration 019 adds read-only event assessments. Normal acknowledged deliveries
use seven days from publication. Dead letters require exhausted attempts and
90 days from `dead_lettered_at`; partial consumer receipts follow that terminal
event decision rather than being independently deleted. Both use strict cutoffs.

Required delivery acknowledgment is the current default registry's sole consumer,
`activity-log.v1`. Missing acknowledgment on a published event, unknown consumers,
invalid receipt times, pending/retrying events, leftover claims/leases, malformed
terminal states and unrecognized event contracts remain held. A regression test
checks the required-consumer list against the actual production registry; any
future handler change requires reviewing the retention contract.

Playback/transcode event types, session/transcode associations and linked playback
activity/jobs remain held. Existing activity, other-event references and recent
linked job failure evidence also protect events. Catalog bridge records remain
unexpired and protect their matching outbox event: `delivered_at` is only a
handoff acknowledgment. This delivery deliberately adds no paired bridge purge.

Known UUID-v4 event identities have the reviewed finite delivery/deduplication
window; custom identities remain held. SSE events are refresh hints, not viewing
history. Reconnection with a retired cursor uses the existing retained-stream
fallback and account filtering, tested after fixture deletion. This provides
bounded replay, not permanent replay of every historical hint. Playback hints
remain held regardless. No client cursor or receipt is treated as a permanent
acknowledgment for viewing history.

## R09: acquisition observations and dependency hold

Migration 019 adds nullable `terminal_at` without backfilling legacy rows. A
database trigger uses the server clock when a row enters stored/failed. It clears
the anchor on return to a live state, preserves an unchanged stored completion,
and refreshes the anchor when a failed record is materially updated. JSON patches
cannot set the column; existing leased queue RPCs continue to work. Even a direct
attempt to replace an existing column value is overwritten by the trigger.

Completed rows have the reviewed eligibility threshold of 30 days after this proven
observation; failed rows use 90 days. This conservative server-observed anchor
replaces the earlier missing-completion/JSON-update proposal without guessing
historical dates. Live rows, active queue leases, retry timestamps, EXDEV failures,
and failures retaining a TorBox job stay protected. Old terminal rows that pass
those checks still receive `asset_dependency_unproven` and cannot be deleted.

The audit found local `media_assets.acquisition_id` and
`audiobook_assets.acquisition_id`, season imports with multiple assets, asset
removal that parks the queue row, and canonical backfill that reads its title.
Cloud source/catalog identities do not establish the absence of these references.
Therefore no acquisition cleanup executor is enabled or exposed in R10. A future
additive reference/preservation bridge and its validation are prerequisites for
making any acquisition eligible. That follow-up is separate from these completed
timestamp and conservative eligibility tasks; do not silently release the hold.

## R10: bounded execution, disabled

Migration 020 moves the existing job/activity rules into one shared row-assessment
function and combines R08/R09 assessments. Both aggregate previews and execution
use this function, avoiding divergent predicate copies. The row-level helpers
are restricted to the service role; the admin GET still returns aggregates only.

Migration 021 adds an internal executor for the explicitly supported root
categories **jobs, activity and events**. Child history/receipts follow parent
cascades and cannot be selected separately. Acquisitions, catalog bridges,
playback sessions, personal data, catalog/source/media records and backups are
outside executable scope.

Two controls must independently authorize an actual batch:

1. The deployment flag `NOVI_RETENTION_EXECUTION_ENABLED` must equal `true`.
   Missing/other values return disabled before making an RPC call.
2. The database owner's `novi_retention_controls` row must enable every requested
   category for that exact server. Rows are absent by default. The service role
   can read controls but cannot create or change them; browser roles have no access.

There is no execution HTTP endpoint, new scheduler, background polling, control
setter or automatic retry. R22/R23 must review the recovery path and release scope
before changing either control or wiring scheduled execution. Existing 90-day
activity pruning remains unchanged, including its already deployed playback hold.

Each batch validates the server/category scope and a **1-100 total-row budget**,
including cascaded history and consumer rows. Oversized parents are skipped.
It excludes all target/reference/definition writers with non-waiting table locks;
reads remain available. A busy writer causes a zero-deletion busy result. It then
takes a fresh READ COMMITTED eligibility snapshot; higher isolation is rejected.
No preview IDs or earlier eligibility decisions are accepted as deletion tickets.
Unreviewed triggers or additional incoming FKs abort the transaction.

Summaries contain counts/status only. Errors roll back; ambiguous network errors
do not trigger retries or claim success. Independently eligible activity can be
removed before reassessing referenced events/jobs in a later batch. Live rows,
playback evidence, failure windows, unknown references and all category holds
apply again at execution time. The batch should be kept small; table writer
exclusion is a deliberate correctness tradeoff to review against release traffic.

## R08-R10 validation and hosted state

58 focused tests pass across retention, event delivery, acquisition queues and
activity. They include additive legacy timestamp behavior, leased queue RPCs,
consumer acknowledgments, strict cutoffs, retries/dead letters, SSE cursor/account
behavior, preservation of catalog/source/queue fixtures, count budgets including
cascades, repeated batches, permissions, malformed summaries, and isolation/schema
guards. Prepared PostgreSQL transactions retain actual competing writer locks:
execution returns busy, then re-evaluates a newly committed reference and preserves
the target. All destructive tests use isolated in-memory synthetic data.
TypeScript, scoped lint and production build pass.

Migrations 019-021 are installed. At `2026-10-18T19:53:40.103Z`, the hosted version-3
preview still returned zero candidates: 22,308 jobs, 22,190 history rows, 128
playback-related activity rows, 14 held bridge records and 13 held playback
sessions. Events/receipts/acquisitions were empty. All database category controls
remain disabled; the deployment flag is unset/off and its adapter returned disabled
without calling cleanup. No hosted execution RPC or prune was invoked, no test
fixtures were inserted into production and no hosted data was purged.
