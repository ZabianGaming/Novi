# One-time test polling cleanup — 2026-10-18

The owner explicitly authorized manually clearing event-dispatch and
acquisition-check jobs from the test period before polling was reduced. This
overrides age/nonterminal holds only for that selected historical inventory; it
does not approve R23, enable automated cleanup, or change retention rules.

## Scope

Server: `novi-kella-dev`. Select only IDs already present in the R22 recovery
inventory and still present in a fresh pre-cleanup snapshot. The selected jobs
were created October 17–18, before the polling reductions.

| Records removed | Count |
| --- | ---: |
| `events.dispatch` jobs | 12,435 |
| `acquisition-tick` jobs | 4,924 |
| Attached job-history rows, via existing foreign-key cascade | 17,241 |
| Total jobs | 17,359 |

The acquisition checks included 4,803 completed, 118 queued and three retry jobs.
These are scheduler records, not TorBox downloads or media source records.

All selected jobs had empty payloads, no running state/claim/lease, no parent or
child job relationship, and no activity/outbox/catalog-event reference. The live
acquisition queue was empty. Deletions used fixed IDs, server and task filters,
excluded running/claimed/leased jobs, and required `updated_at` no later than the
fresh snapshot. Batches stopped on errors or changed/missing records. Each batch
recorded returned IDs in an ignored local journal.

## Recovery and verification

Before deletion, `.novi/manual-test-job-cleanup/before.json.gz` captured 22,312
jobs, 22,194 history rows, 17 task definitions and 266 activity records, with empty
event/receipt tables. SHA-256:
`d7e6cc9799ce0b4bf1bdbf92367be0e81ce1fcdec795346f9019c770008b0de9`.
An isolated PostgreSQL restore passed full-payload checksum and foreign-key/check
constraint verification. The export is paged, not a transaction-consistent whole
database backup; it is private, gzip-compressed and excluded from Git.

Post-cleanup evidence is stored privately beside the export in
`deletion-journal.json` and `after-proof.json`. Completed at
`2026-10-19T01:20:45.331Z` (October 18, 9:20 PM America/New_York): remaining jobs
and history each total **4,953**, with zero selected jobs or linked history
remaining. Full-payload comparisons passed for retained jobs/history, task
definitions, activity and event outbox/catalog events. Video progress remained
eight rows and audio progress zero. History/watch-coverage counts were unavailable
through this credential; the cleanup issues no personal-table mutations and the
reviewed job cascade reaches only task history.

This operation changes no runtime, schema, schedule, task definition or retention
control. Playback sessions, resume positions, watch history/time, catalog,
sources, acquisition records and TorBox files are outside its mutation scope.
R22's earlier zero-candidate snapshot remains a historical report, not the current
job count. R23 rollout approval and later verification tasks remain pending.
