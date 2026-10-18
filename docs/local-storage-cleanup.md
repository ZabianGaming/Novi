# Local test-data cleanup

Completed 2026-10-18 on `cloud-migration`, following the
[local storage audit](local-storage-audit.md).

The owner authorized deleting retired SQLite records, disposable test backups and
old development artifacts. Schema removal was explicitly deferred. No application
code, processing, hosting, environment configuration or browser storage changed.

## Removed

- **617,723 SQLite rows** from retired local authorities and unneeded identity
  records. This includes 308,157 old job runs, 308,157 old task-history rows,
  1,165 activity rows, old personal/settings/device/event records and cloud-owned
  metadata copies. Cloud modes were verified before deletion; no local fallback
  was introduced.
- **10 legacy local backup snapshots** and **1 newer local test backup payload**.
  The exact matching server/storage/backup-ID entry was also removed from
  Supabase backup metadata so it would not point to deleted contents. No other
  cloud table was modified.
- **387 old development files**, totaling **46,819,380 bytes** (44.7 MiB): preview
  directories, verification screenshots, old build/test logs and reports,
  one-off inspection scripts, a decoded test segment and inactive launcher logs.

SQLite compaction reduced the main database from **298,672,128 bytes** (284.8 MiB)
to **671,744 bytes** (656 KiB). Together with artifact removal, this reclaimed
approximately **329 MiB**. SQLite managed checkpointing and compaction itself;
its WAL/SHM files were not manually deleted.

## Preserved

- Every schema/table/index and all 16 application schema-migration records.
  The schema definition hash was identical before and after cleanup.
- All 20 conversion-job records, 46 subscriptions and their 46 linked local
  playback sessions, plus 11 source and 17 catalog identities needed by retained
  associations. Recursive parent identities were preserved as well.
- The worker's backup storage identity, so future backups retain the same worker
  scope. This is operational identity, not snapshot content.
- Empty asset inventory, `library_files`, `trickplay_sets` and other schema.
  Whether their supporting features are still needed remains a later review.
- Deployment/environment files, running web/worker processes and their current
  log files, the library root/index snapshot, the existing untracked root Vite
  cache, the reusable starter-resolution cache and Tailscale setup state.
- Supabase application data, except the one explicitly disposable backup entry;
  no account, progress, catalog, source, queue, event or activity history was
  deleted from cloud authority. Browser caches/outboxes were not touched.

## Verification

- SQLite integrity and foreign-key checks passed after transactional deletion
  and compaction. Protected rows and all schema definitions remained intact.
- Retired job/task/settings/backup stores remained empty during verification.
- Hosted catalog/source counts remained **22 items / 18 sources**; backup
  metadata for this server became empty after the test snapshot was discarded.
- An existing cloud item, source, device and direct-play session loaded without
  SQLite. Cloud configuration and household statistics also remained available.
- Running device, resume and resolve APIs returned 401 without a session; auth
  configuration returned 200. The authenticated worker readiness check passed.
- No application source changed, so the full regression suite was not rerun.
  Validation focused on the actual cleaned data, running services and hosted reads.

Detailed count/file manifests and verification results remain ignored under
`.novi/local-cleanup-20261018.json`,
`.novi/local-artifact-cleanup-20261018.json` and
`.novi/local-cleanup-verification-20261018.json`. Runtime data, backup contents,
credentials and generated verification artifacts are excluded from Git.
