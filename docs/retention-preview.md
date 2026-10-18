# R05-R07: read-only retention preview

Updated: 2026-10-18. The shared interface now evaluates jobs, task history and
activity (R06/R07). Other categories remain unevaluated pending their own tasks.
It does not enable new cleanup or a purge.

`GET /api/v1/admin/retention/preview` requires a signed-in owner or administrator.
It rejects query parameters, derives the server scope from deployment
configuration and returns `Cache-Control: private, no-store`. Anonymous callers
receive 401; members receive 403 before any inventory fetch. No mutation handlers
are exported. Missing configuration, unavailable storage and malformed inventory
return a sanitized 503 without a local-data fallback.

The current report is version 2 with `mode: partial_eligibility_preview` and
`canDelete: false`. R05's original version 1 inventory builder/RPC remain available
as internal primitives, not an alternate deletion route.
It includes jobs, task history, activity, events, receipts, catalog bridge events,
playback sessions and acquisitions, each measured in rows:

| Field | Meaning in this delivery |
| --- | --- |
| `totalCount` | Exact count in the configured server scope, at the database snapshot. |
| `eligibleCount` | Evaluated candidate count for jobs/history/activity; `null` for unevaluated categories. Candidates are not approved for deletion. |
| `protectedCount` | All unevaluated rows, or evaluated rows that fail any required eligibility check. |
| `protectionReasons` | One exclusive primary reason per protected row. Counts sum to the protected count; higher-priority holds can conceal additional reasons. |
| `observedRange` | Earliest/latest creation time (receipt processing time for receipts), with invalid timestamp count. This is inventory context, not a deletion age anchor. |
| `policyCutoffs` | Approved operational or explicitly deferred proposed periods, their intended anchors and strict older-than cutoff timestamps. These do not imply row eligibility. |
| `eligibleAgeRange` | For evaluated categories, earliest/latest eligible age anchor: final job completion for jobs/history, creation for activity. Null endpoints when there are no candidates. |

History/receipt policies name parent age anchors. Completed acquisitions explicitly
report the missing completion anchor. Playback proposals remain deferred; catalog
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
