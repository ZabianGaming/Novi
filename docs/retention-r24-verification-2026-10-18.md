# R24 post-rollout verification — 2026-10-18

Status: **in progress**, not a completed scheduled-run or live playback sign-off.
Scope remains the operational and optional resume release approved in R23.
This pass changes no runtime, schedule, policy, control or real user preference.

## Evidence collected

Fresh owner snapshot: `2026-10-19T01:47:59.239391Z` (October 18, 9:47 PM New York).
Server `novi-kella-dev`. The reusable owner query
`retention-r24-verification.sql` is READ ONLY: it reports logical inventory,
recent maintenance/results, post-rollout job states, controls and fresh eligibility.
It invokes no executor and contains no credentials or personal account data.

| Check | Observed result |
| --- | --- |
| Same-key replay of the completed R23 validation job | Same original job returned; zero queued jobs, zero executed results; no new history |
| Separate live repeat pass | Job `9da884c6-22cc-46fb-84db-2aaa4d6e87fe` completed once; attempts=1/maxAttempts=1 |
| Operational repeat result | `completed`, totalDeleted=0; every per-table deletion count zero |
| Optional resume repeat result | `complete`, expired=0 |
| Fresh preview | Zero operational candidates; no finite accounts or expiry markers |
| Post-rollout failures/retries | None; only the new completed validation job was added after R23's first pass |
| Database controls | Exactly jobs/activity/events for this server; separate resume singleton enabled |
| Maintenance definition | Existing activity.prune, every 43,200 seconds, maxAttempts=1 |
| Retained operational payloads | All prior jobs/history, definitions, activity, events and receipts identical |
| Personal payloads | All six tables identical to R23: eight video positions, one history row, two coverage rows; zero audio positions/preferences/epochs |

Both live passes used the authenticated existing application task tick, exercising
the actual adapters and durable queue. The repeat was an explicitly initiated
manual validation pass, **not** evidence that a subsequent scheduled bucket ran.
The R23 job's completion time is `2026-10-19T01:31:27.516Z`; the current half-day
bucket's scheduled job predates rollout and therefore has the old three-attempt
definition and old result format. It must not be counted as a new-policy run.

The snapshot still protects 3,701 playback-related jobs and all 266 activity rows;
14 catalog bridges and 17 technical sessions remain excluded. All 1,252 other
baseline jobs are within their retention period. No retention hold was released.

## Growth and recovery

Full-payload comparison between R23's post-pass export and R24's pre-pass export
found **no changes at all** across the operational export tables. After the new
manual validation, the only additions are:

| Table | R23 / R24 before | R24 after | Compact JSON bytes added |
| --- | ---: | ---: | ---: |
| Job runs | 4,954 | 4,955 | 1,043 |
| Job history | 4,954 | 4,955 | 399 |
| Activity | 266 | 266 | 0 |
| Events / receipts | 0 / 0 | 0 / 0 | 0 |

Total diagnostic growth was **1,442 bytes of compact exported JSON**, entirely
attributable to the requested manual pass. This is not physical Supabase database
usage: PostgreSQL indexes, row/page overhead, dead tuples, other tables and other
project data are outside that measure. The owner query separately measures
PostgreSQL's JSON text representation, which includes different whitespace.
The approximately 16-minute pre-repeat observation is too short to extrapolate
daily growth or prove multi-day idle behavior.

Fresh private recovery in `.novi/r24/before-operational.json.gz` contains 17
definitions, 4,954 jobs/history each, 266 activity and zero events/receipts.
Isolated PostgreSQL restoration passed full payload hashes and FK/check
constraints. Compressed size 771,173 bytes; SHA-256
`0722ec6e17704de2d9235ddecd3f7ef7ce2007b9dc396f42ad75aeca132a215c`.
This is a paged, local, ignored gzip export, not an encrypted/off-site or whole
database backup. R23's personal recovery copy still matches every current personal
payload, confirmed by a fresh owner export. Future nonempty deletion needs current
scope/recovery review as already documented.

Private evidence: `replay-proof.json`, `repeat-pass.json`, `owner-review.json`,
`before-operational.json.gz` and its verification, `after-operational.json.gz`,
`after-personal.json.gz`, `preservation-proof.json`, `regression-tests.log` and
`verification-proof.png`. Recovery copies and real data are excluded from Git.

## Automated checks and remaining work

All **74 focused checks pass** across retention maintenance, eligibility,
execution/preview/recovery, resume expiry/client fencing, viewing history,
measured watch time and direct-delivery security. These exercise synthetic nonempty
batches/cascades, repeat safety, failure/90-day exceptions, active/unknown/Never
holds, busy writers, stale devices, real elapsed-time/overlap rules and bounded
one-attempt failures. They are isolated automated evidence, not hosted real-user
expiry evidence. Runtime is unchanged from R23, whose full 964 tests, build,
TypeScript and lint passed; this documentation/verification pass does not rerun
that entire suite or build.

- [x] Replay safety and separate bounded live repeat.
- [x] Fresh preview/control/definition/failure review.
- [x] Recovery restoration and complete preserved-payload comparison.
- [x] Short-window measured growth and 74 relevant regressions.
- [ ] First subsequent scheduled run: next UTC bucket is **2026-10-19 12:00**, or
  **October 19 at 08:00 America/New_York**, with the existing idle sweep potentially
  delaying execution by about 15 minutes. Verify trigger=schedule, its expected
  bucket key, one attempt and both bounded result summaries; do not accelerate the
  clock, replay old buckets or label a manual pass as this observation.
- [ ] Representative desktop/mobile playback with resume, followed by session,
  error and durable history/watch-time review. The owner has been asked to test;
  no new cross-device test has been confirmed in this pass.
- [ ] Review longer-window growth and any subsequent failure/busy outcomes.
- [ ] Before the first real nonempty purge, refresh the applicable recovery and
  compare actual affected counts with current eligibility. No account currently
  opts into finite expiry, so production position deletion has not been observed;
  do not change a real preference or age real records just to make a test pass.

No new recurring monitor or frequent polling was created for these future checks.
Keep R24 open until its required live/scheduled evidence is recorded; R25 remains
a separate task.
