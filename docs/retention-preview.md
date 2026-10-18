# R05: read-only retention inventory

Delivered: 2026-10-18. This is the shared preview interface, with category
eligibility reserved for R06-R09. It does not enable new cleanup or a purge.

`GET /api/v1/admin/retention/preview` requires a signed-in owner or administrator.
It rejects query parameters, derives the server scope from deployment
configuration and returns `Cache-Control: private, no-store`. Anonymous callers
receive 401; members receive 403 before any inventory fetch. No mutation handlers
are exported. Missing configuration, unavailable storage and malformed inventory
return a sanitized 503 without a local-data fallback.

The report is version 1 with `mode: inventory_only` and `canDelete: false`.
It includes jobs, task history, activity, events, receipts, catalog bridge events,
playback sessions and acquisitions, each measured in rows:

| Field | Meaning in this delivery |
| --- | --- |
| `totalCount` | Exact count in the configured server scope, at the database snapshot. |
| `eligibleCount` | `null`: eligibility has not been evaluated, not zero candidates. |
| `protectedCount` | All rows; later category tasks may establish candidates. |
| `protectionReasons` | Eligibility unavailable, playback preservation required, or unresolved bridge policy. |
| `observedRange` | Earliest/latest creation time (receipt processing time for receipts), with invalid timestamp count. This is inventory context, not a deletion age anchor. |
| `policyCutoffs` | Approved operational or explicitly deferred proposed periods, their intended anchors and strict older-than cutoff timestamps. These do not imply row eligibility. |

History/receipt policies name parent age anchors. Completed acquisitions explicitly
report the missing completion anchor. Playback proposals remain deferred; catalog
bridge events have no approved independent policy. No record contents, titles,
queries, payloads, resume positions or watch history are returned.

Migration `202610180017_retention_inventory.sql` adds a stable, invoker-security
aggregate RPC. Only the existing service role can execute it; browser roles are
denied, and no table access is expanded. All eight counts/ranges share one SQL
statement snapshot. The application applies a ten-second request timeout. There
is no scheduler, idle polling or persistent preview output.

## Verification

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
