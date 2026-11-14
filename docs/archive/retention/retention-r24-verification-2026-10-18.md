# R24 post-rollout verification — 2026-10-18

Status: **complete for the currently eligible, zero-deletion release**. Scheduled
execution, owner playback, follow-up logs/preservation and overnight growth are
verified. First-nonempty-purge recovery remains a standing operational requirement,
not a reason to age records or change a real user's preference for validation.
Scope remains the operational and optional resume release approved in R23.
This pass changes no runtime, schedule, policy, control or real user preference.

## October 19 scheduled-run and owner playback follow-up

At `2026-10-19T12:14:14.509Z`, the hosted queue confirmed the first post-rollout
scheduled retention job, `c29fe474-1ceb-4c56-bb42-acb87985f8c4`, completed. Its
key is `schedule:activity.prune:41491`, trigger `schedule`, attempts=1 and
maxAttempts=1, with no error code. It started at **08:11:06.573** and completed
at **08:11:08.560 America/New_York**. The timing falls inside the documented
approximately 15-minute idle-sweep allowance after the 08:00 bucket opened.

Both results matched the reviewed zero-candidate outcome: operational
`completed`/totalDeleted=0 with all five deletion counts zero; resume
`complete`/expired=0. Canonical verification, stale-metadata refresh and the
verified backup also completed once without an error in that bucket; no backup
was pruned. Evidence: `.novi/r24/scheduled-run-2026-10-19.json`.

The owner also confirmed playback working on October 19. This records the live
user result; it does not claim a fresh session/history/watch-time log inspection.
R24 remains in progress for that evidence, longer-window growth review and the
first nonempty-purge recovery check. No runtime or control changes were needed.

## Evidence collected

Final follow-up at `2026-10-19T12:23Z`: all baseline operational rows remained
byte-for-byte equivalent after canonical JSON comparison. Since the prior repeat
snapshot, exactly four scheduled jobs/history pairs were added (backup, canonical
verification, stale metadata and retention), all completed once; activity grew
from 266 to 287, entirely due to 21 playback diagnostics. Compact exported JSON
grew 20,711 bytes over approximately 10.5 hours, including those diagnostics.
This is measured short-window logical growth, not a physical database-size or
long-term daily forecast. No new failed/retry jobs or busy cleanup outcomes were
observed. Jobs/history now total 4,959 each; events/receipts remain empty.

The new technical playback session started at 07:25:29 New York time, used a
direct-play plan/file delivery, advanced to 663.228 seconds and stopped normally
at 07:25:59 with no failure code. There were no error-severity diagnostics.
Waiting and two stalled warnings were followed by playing events; they are
recorded buffering observations, not a retention failure. Only one new technical
session is present in this review window; the owner's cross-device confirmation
is separate evidence and must not be represented as two newly observed sessions.

Personal verification retained all eight progress rows, with one expected newer
playback update, preserved the existing viewing's first observation and advanced
its last observation. Both old coverage rows were unchanged and one new stream
coverage row was added. No preference or expiry marker was added. Fresh final
operational and personal exports both passed isolated full-payload/FK/check
restore drills. Evidence is private under `.novi/r24/`: `final-playback.json`,
`final-owner-review.json`, `final-proof.json`, `final-operational.json.gz`,
`final-personal.json.gz` and their verification files. This closes the live and
growth checks without claiming a real nonempty production purge occurred.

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
- [x] First subsequent scheduled run: **October 19 at 08:11 America/New_York**;
  trigger=schedule, expected bucket key 41491, one attempt and both zero-deletion
  bounded summaries confirmed. No clock acceleration or manual substitute.
- [x] Representative desktop/mobile playback confirmed by owner; follow-up session,
  error, resume/history/watch-time preservation review completed October 19.
- [x] Review overnight growth and subsequent failure/busy outcomes, with the
  measured-window limits stated above.
- Standing runbook requirement: before the first real nonempty purge, refresh the applicable recovery and
  compare actual affected counts with current eligibility. No account currently
  opts into finite expiry, so production position deletion has not been observed;
  do not change a real preference or age real records just to make a test pass.

No new recurring monitor or frequent polling was created for these future checks.
R24's required live/scheduled evidence is recorded. Real finite-policy expiry and
nonempty production cleanup remain unobserved because there are no candidates;
retain the standing recovery/impact check for that future operation. R25 is a
separate presentation task.
