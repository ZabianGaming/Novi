# R22 release review — 2026-10-18

Status: **review complete; nothing enabled or deleted**. Snapshot:
`2026-10-19T01:01:29.107207Z` (October 18, 9:01 PM America/New_York).
Operational server: `novi-kella-dev`. Resume expiry is separately scoped to
personal accounts across this Supabase project, as implemented in R20.

## Exact proposed scopes

1. **Operational cleanup:** jobs with their cascaded history, ordinary activity,
   and acknowledged/dead-letter events with their cascaded consumer receipts.
   Apply only the approved 7/30/90-day rules and existing eligibility predicates.
2. **Optional resume expiry:** only accounts that explicitly select finite days.
   Never remains the default. Use actual-viewing inactivity, all existing holds,
   generation fencing and device reconciliation; keep history and measured time.

R23 approval must identify operational cleanup, resume expiry, or both. These
are independent controls. This document is a proposal, not permission to enable.
Acquisitions, catalog bridges, technical playback sessions, playback-related
activity/jobs, catalog/sources/media, watch history/time, bookmarks, account data
and backups are excluded from operational cleanup. Technical playback cleanup
still needs its own eligibility/executor work and review.

## Fresh hosted impact

| Records | Total rows | Eligible now | Protected / held now |
| --- | ---: | ---: | ---: |
| Jobs | 22,312 | 0 | 22,312 |
| Job history (child rows) | 22,194 | 0 | 22,194 |
| Activity | 266 | 0 | 266 |
| Events | 0 | 0 | 0 |
| Event receipts (child rows) | 0 | 0 | 0 |
| Resume/progress records, all accounts | 8 | 0 | 8 |
| Catalog bridge events, excluded | 14 | Not evaluated | All 14 held |
| Technical playback sessions, excluded | 17 | Not evaluated | All 17 held |
| Acquisitions, excluded from execution | 0 | 0 | Dependency hold remains |

There is **no current historical purge to perform**. Eligible age ranges are
null because candidate sets are empty, not because timestamps are missing.
All operational inventory timestamp checks passed.

Operational protection breakdown:

- Jobs: 18,490 inside their retention period; 3,701 playback-held; 121 nonterminal
  (118 queued, 3 retry). Nonterminal work is never deleted just for being old.
- History: 18,490 inside the parent period; 3,701 playback-held; 3 linked to
  nonterminal work. History follows its parent, never an independent expiry.
- All 266 activity records are playback-held, regardless of severity or age.
- Resume: seven records held by Never; one has no resume offset. No accounts
  currently have finite expiry preferences, and there are zero expiry markers.

The job classification check found 22,191 completed jobs in the ordinary 7-day
class and no completed jobs requiring the recovered-failure exception. That
includes the 3,701 playback-held jobs: the class does not override the hold.
There are no failed/cancelled/dead-letter terminal jobs or events in this sample.
The retry jobs are still nonterminal; their retention clock has not started.

Failure/cancellation/dead-letter jobs and successful jobs with prior failure
evidence keep 90 days after final terminal completion. Ordinary success is 7
days; info/debug activity is 7, warning is 30, error is 90. Acknowledged events
are 7 days after publication; dead letters are 90 after terminal failure.
Failure-linked evidence, unknown contracts/references, active leases, retries,
playback and catalog-bridge holds still take precedence.

The oldest observed jobs/history were created October 17; all are currently
younger than seven days. Future eligibility is **not guaranteed** by aging alone:
the executor re-evaluates replay, reference, failure and lifecycle conditions.

## Cascades and deployment controls

Hosted incoming-FK inspection found exactly the two already-reviewed cascades:

| Deleted parent | Cascaded child | Additional rows eligible now |
| --- | --- | ---: |
| `novi_job_runs` | `novi_task_history` | 0 |
| `novi_event_outbox` | `novi_event_consumers` | 0 |

There are no incoming FKs to either progress table, and no non-internal triggers
on the five operational deletion tables. Both facts match the executor's current
schema guard. Resume fencing triggers are intentionally on the progress tables.

No operational database control row is enabled for this server. The resume
singleton is false. Both deployment flags are off/unset:
`NOVI_RETENTION_EXECUTION_ENABLED` and `NOVI_RESUME_EXPIRY_ENABLED`.
No execution RPC, activity prune, control write or schedule change was invoked.

## Recovery confirmed for this review

Novi's config backups do not cover these Supabase datasets. Separate, ignored
local recovery files were created and restored **only into isolated in-memory
PostgreSQL**. Full payload checksums, row counts, checks and FKs passed:

| Checkpoint | Contents restored | Compressed size | SHA-256 |
| --- | --- | ---: | --- |
| Operational server | 17 task definitions; 22,312 jobs; 22,194 history; 266 activity; zero events/receipts | 3,443,080 bytes | `4a5346e7c1b0ab99996110078956eb0fdea0aa53016918d2a778f93278d65509` |
| Personal resume/preservation | 8 video progress; 1 viewing; 2 coverage rows; zero audio progress/preferences/epochs | 1,962 bytes | `fd0a6d9ee3963d7ed29353d71fc35a995ef4c45e9681a636ff7052f9154167fe` |

Files: `.novi/r22/operational-recovery.json.gz`,
`.novi/r22/personal-recovery.json.gz`, `recovery-manifest.json` and
`recovery-final-proof.json`. They contain real data and are excluded from Git.
They are gzip-compressed, not encrypted. Final drills passed at 01:07:06 and
01:07:07 UTC, respectively. The personal export is a single-statement snapshot;
the operational export is paged, with stable before/after counts and duplicate
checks, **not** a transaction-consistent full database backup. Its imported
parent/child records and payloads nevertheless passed the actual local rehearsal.

The checked-in helper `scripts/retention-recovery.mjs` provides SELECT-only
operational export and local-only `verify` / `verify-personal` commands. It has
no hosted restore, deletion, control or scheduling mode. The owner-only personal
query is `resume-recovery-export.sql`; the read-only report query is
`retention-release-review.sql`. Preserve these checkpoints independently of this
machine if recovery must survive disk loss. They are a retention rollback aid,
not a scheduled off-site backup product or an auth/account backup. The personal
rehearsal uses UUID-only auth stubs; production accounts are never recreated.

Repeat an operational checkpoint from the repository root with a new filename:

```powershell
node --env-file-if-exists=.env.local scripts/retention-recovery.mjs export .novi/r22/new-operational.json.gz
node scripts/retention-recovery.mjs verify .novi/r22/new-operational.json.gz
```

For personal data, run the owner-only SELECT, save its JSON result as a private
gzip file, then use `verify-personal`. Never put exports or credentials in Git.

Recovery procedure for an accidental rollout deletion:

1. Stop the selected execution flags/controls and scheduled executor. Preserve
   the checkpoint, file hashes, preview and affected-count evidence.
2. Rehearse the checkpoint again in isolation; compare missing IDs with current
   authoritative data and the approved deletion scope. Do not blindly replace
   entire tables or replay queued jobs/events from a stale snapshot.
3. With a separately reviewed owner-connection restore, merge only confirmed
   missing approved records. Restore parent jobs/events and children in one
   transaction, preserving original IDs, acknowledgment/terminal state and
   idempotency. Never reset an existing event identity sequence backward.
4. For an intentionally restored resume position, verify the account still exists
   and reconcile to its **current** generation. Do not roll back epochs, recreate
   deleted accounts, overwrite newer progress, or restore untouched viewing/time
   tables. Validate after restoring; resume execution only after the discrepancy
   is understood and a new review authorizes it.

No production restore was attempted. Refresh/verify the applicable checkpoint
before the first nonempty purge or a materially changed scope; this dated export
does not cover records created afterward.

## Concrete R23 proposal for approval

- Schedule only the explicitly approved scope(s), twice daily using the existing
  maintenance cadence; no frequent empty polls or tight catch-up loops.
- Start with at most **one 100-total-row operational batch per pass**, including
  child cascades: at most 200 operational rows/day. Resume, if separately approved,
  gets at most **100 positions per pass**, plus position-free marker writes.
  Throughput can be reviewed after R24 evidence; legacy backlog is not a reason
  to expand deletion in the initial release.
- Re-preview immediately before rollout, verify current recovery coverage and
  controls, and call only the selected bounded executor. Today the expected
  affected count is zero for both scopes. Busy/empty/error stops that pass;
  unexpected nonzero counts require investigation, not automatic repeated calls.
- Keep the playback-data hold, acquisition/bridge holds, Never default, personal
  history/time and every excluded category intact. Do not add a historical purge
  or release technical-session retention under this approval.
- R24 then checks repeat passes, failures, growth and representative playback.
  Enabling a finite preference remains an account user's deliberate choice.

R23 is **not performed** in R22. Approval must refer to this scope, budget and
recovery boundary; changed previews or dependencies require an updated review.

## Validation

28 focused tests pass across recovery tooling, retention eligibility/execution
and resume safety. Recovery tests include pagination beyond 1,000 rows, nonempty
history/event-receipt restoration, nonzero generations, video/audio offsets and
measured intervals, precision, corruption/wrong-owner scope and unsafe-number
rejection. Scoped lint and whitespace checks pass. No application runtime code
or database schema changed, so the previously passing application build/full
suite was not rerun for this read-only review and isolated tooling.
