# Manual legacy polling purge — October 19, 2026

Completed at `2026-10-19T12:57:38.679Z` (08:57 America/New_York), following
the owner's explicit authorization to discard the remaining legacy test polling
data. This was a one-time purge of fixed historical job IDs, not a change to
automatic retention or an authorization to delete all remaining test datasets.

| Legacy task | Jobs deleted |
| --- | ---: |
| `playback.reconcile-transcodes` | 2,466 |
| `playback.expire-sessions` | 1,235 |
| `jobs.recover-leases` | 1,235 |
| **Total jobs** | **4,936** |
| Attached history removed by the existing FK cascade | **4,936** |

All 9,872 targeted rows are gone. There are **23 jobs and 23 attached history
rows left**, with full retained payloads unchanged. The removed record payloads
represent approximately **6.43 MB of compact JSON** (6,432,866 bytes, excluding
array separators). This is a logical payload estimate; it does not measure an
immediate reduction in PostgreSQL allocated disk space or include index overhead.

## Scope and checks

- Intersected the previously reviewed historical IDs with a fresh export; checked
  exact counts, terminal state, empty payloads, absent active claims/leases and
  absent activity, acquisition, catalog and parent/child job references.
- Deleted in batches of at most 100 fixed IDs, constrained to this server and
  these three task keys, excluding running/claimed/leased or newer-updated rows.
  Recorded returned IDs in a private journal; verified zero target jobs/history
  remained and compared every retained job/history payload.
- Task definitions, activity, event outbox and catalog event payloads are
  unchanged. No media, source, catalog, account, settings or technical playback
  session deletion was requested or performed.
- An owner read-only export after deletion matches all six personal table
  payloads from the pre-purge recovery checkpoint: eight video progress records,
  one viewing-history record, three watch-coverage records, and zero audiobook
  progress, resume epochs or saved viewing preferences. Resume, history and
  measured watch time are preserved.
- The 287 activity records, 18 technical playback sessions and 14 catalog bridge
  records remain outside this purge. No application, schema, schedule, control
  or retention-policy change was made. Existing playback/acquisition/bridge
  cleanup exclusions continue to apply to automatic maintenance.

## Recovery and evidence

Fresh private operational recovery file:
`.novi/legacy-polling-purge-2026-10-19/before.json.gz` (774,076 bytes).

SHA-256: `baae01d6c687140ca8941ce9d701509a31654e062d9cdf633c4e8bdc443b69a5`.

Before deletion, all 17 definitions, 4,959 jobs, 4,959 history rows and 287
activity records restored successfully into isolated in-memory PostgreSQL.
Full-payload checksums and FK/check constraints passed at
`2026-10-19T12:57:22.446Z`. No hosted restore was performed.

The same ignored directory holds `before.json.gz.verification.json`,
`deletion-journal.json`, `after-proof.json`, `after-personal.json.gz` and
`personal-proof.json`. Personal full-payload preservation passed at
`2026-10-19T12:59:37.209Z`. Recovery files contain private data and remain outside
Git; keep them available if a reversal is needed. These checks validate this
data operation; the application test suite was not rerun because no runtime
code changed.

The [earlier recovery/impact review](retention-recovery-impact-2026-10-19.md)
records the historical pre-purge inventory. Its automatic-retention assessment
does not include this subsequently authorized manual exception.
