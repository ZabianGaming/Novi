# Retention recovery and impact review — October 19, 2026

Historical pre-purge snapshot: the owner subsequently authorized a
[manual legacy polling purge](legacy-polling-purge-2026-10-19.md), leaving 23 jobs
and 23 attached history rows. Counts below describe the earlier read-only review.

Result: **current scope reviewed; zero deletion candidates**. Read-only hosted
snapshot at `2026-10-19T12:42:21.911354Z` (08:42 America/New_York).
Server: `novi-kella-dev`; personal resume scope: all accounts in this project.
No hosted deletion, restore, execution RPC, control write or schedule change was
performed. The already-approved twice-daily maintenance remains enabled.

## Current impact

| Records | Present | Eligible now | Why retained |
| --- | ---: | ---: | --- |
| Jobs | 4,959 | 0 | 3,701 playback-held; 1,258 inside retention period |
| Attached job history | 4,959 | 0 | Follows the same parent-job holds |
| Activity | 287 | 0 | All playback-held |
| Events / consumer receipts | 0 / 0 | 0 / 0 | Empty |
| Video/audio progress | 8 / 0 | 0 | Seven Never-policy records; one with no resume position |
| Viewing history / watch coverage | 1 / 3 | Outside deletion scope | Durable personal preservation |
| Technical playback sessions | 18 | Outside deletion scope | Playback cleanup remains excluded |
| Catalog bridge records | 14 | Outside deletion scope | Bridge cleanup remains excluded |
| Acquisitions | 0 | 0 | Acquisition execution remains excluded |

All 4,959 current jobs are completed and in the ordinary seven-day class. There
are no current failure/recovered-failure exceptions or nonterminal jobs in this
snapshot. The approved 90-day failure rules remain intact; age never overrides
playback/reference/replay/lease safeguards. There are no finite resume accounts
or expiry markers, and no preference was changed for this review.

The earliest existing non-playback job's seven-day age boundary is
**October 24, 2026 at 14:53:06.516 America/New_York**
(`2026-10-24T18:53:06.516Z`). This is a lower bound for clearing an age hold,
**not a promise that the job becomes deletable**: final reference, replay,
failure/lifecycle and schema checks still apply. New records and future account
choices can change impact, so this is a dated review rather than indefinite
clearance for a future nonempty purge.

## Controls and dependency boundary

- Both deployment flags remain true. Owner operational controls permit exactly
  `jobs`, `activity`, `events` for this server; the separate resume control is true.
- The existing `activity.prune` definition remains every 43,200 seconds with
  maxAttempts=1. Budgets remain one 100-total-row operational batch, including
  cascades, and one 100-position resume batch per pass, with additional
  position-free marker writes. No new polling, automatic retry or drain loop.
- Hosted dependency inspection still finds exactly two incoming deletion
  cascades: jobs → task history, and events → consumer receipts. No incoming FK
  to either progress table and no non-internal trigger on the five operational
  deletion tables was found. This matches the reviewed executor boundary.
- Catalog, sources, media, settings, accounts, backups, completion and durable
  viewing history/watch coverage remain outside operational cleanup. Resume
  expiry retains its deliberate finite-policy and active/unknown/Never guards.

## Fresh recovery coverage

Private directory: `.novi/recovery-impact-2026-10-19/`. Both files were created
fresh and restored **only into isolated in-memory PostgreSQL** before reporting
success. Full restored payload checksums and FK/check constraints passed:

| Recovery file | Contents | Compressed bytes | SHA-256 |
| --- | --- | ---: | --- |
| `operational.json.gz` | 17 definitions; 4,959 jobs; 4,959 history; 287 activity; zero events/receipts | 774,076 | `57ed0271acfde9fb396458daec57629ae92098365a3be376e05d88d37e3379a7` |
| `personal.json.gz` | Eight video progress; one viewing history; three coverage; zero audio progress/preferences/epochs | 2,062 | `6068dc8ee6fa42f44e9c3075fd2888befc18c094be97aa2306c03bc21beecd55` |

Restore drills passed at `12:43:23.935Z` and `12:43:25.254Z`, respectively.
The manifest verifies the scoped counts, checksums, zero eligible impact,
maintenance cadence/attempt budget and deployment flags. Every operational and
personal payload also matches the final R24 checkpoint; no post-R24 loss or
unexpected mutation was found.

The operational export is paged with stable counts and duplicate checking,
not a transaction-consistent whole-database snapshot. The personal export is a
single owner SELECT; restore rehearsal creates UUID-only auth stubs, never real
accounts. These local gzip files are not encrypted or an off-site backup service.
They cover the listed retention-related tables, not auth credentials, catalog,
source/configuration data, media or every Supabase dataset. Those exclusions are
outside the approved mutation scope in this review.

Private supporting evidence: `review.json`, `manifest.json`, both gzip files and
their `.verification.json` proofs, and `impact-proof.png`. Real account/diagnostic
data and exports remain ignored by Git; only this aggregate report is committed.

## Outcome and future recovery procedure

There is nothing eligible to purge today. This review validates the existing
zero-impact release and refreshes its scoped recovery checkpoint. It does not
widen policy scope, release excluded datasets or authorize a manual historical
purge. Fresh impact and recovery evidence remains required before the first real
nonempty purge, especially if records/preferences/dependencies have changed.

If a discrepancy is found, disable the relevant existing owner control first;
verify the export in isolation and identify the exact missing approved records.
An owner-reviewed restore must merge only those records while preserving current
IDs, idempotency and event acknowledgments, not replay old work or replace whole
tables. Personal restoration must preserve current account identities, newer
progress, viewing history/time and **current** resume generations; never roll
epochs backward. The detailed R22 merge/sequence safeguards remain applicable.
No live restore or recovery-control change was attempted in this review.

No application code/schema changed. Validation consists of the fresh hosted
preview/dependency review, both full-payload isolated restore drills, manifest
assertions and comparison against R24. The previously passing 966-test R25 suite
and release build remain the runtime baseline; no unnecessary rebuild was run.
