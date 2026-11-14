# Remaining local data audit

Reviewed 2026-10-18 on `cloud-migration`, after household statistics migration 012.
Scope: persisted application data, files and browser storage. Moving FFprobe,
FFmpeg, workers, scheduling or the web application to a different host is excluded.
This audit changes no application behavior and migrates/deletes no records.

Follow-up: the owner-authorized [local cleanup](local-storage-cleanup.md) removed
retired records, test backup contents and old development artifacts later on
2026-10-18. Counts below are the **pre-cleanup audit snapshot**. All schema and
worker associations were preserved; the cleanup report records the retained data.

## Findings

The configured installation selects Supabase for configuration, catalog, sources,
jobs, playback, policy, events, activity and backup metadata. Personal progress,
watchlists, playlists, audiobook progress/bookmarks/follows and household statistics
also have cloud authority. Remaining SQLite tables do not by themselves mean those
migrations are incomplete: many contain old test records or worker projections.

The following persisted data remains local. Metadata can be moved independently
of the process that produces it; no worker relocation is implied by this list.

| Remaining data | Local storage and evidence | Storage follow-up |
| --- | --- | --- |
| Video asset/file inventory and asset-linked stream facts | SQLite `media_assets`, `media_files`, asset-linked `media_streams`. Writers/readers: `modules/library/discovery.ts:39`, `modules/acquisition/service.ts:390`, `app/api/v1/library/status/route.ts:33`. Canonical catalog/source facts already have Supabase counterparts. | Migrate remaining asset-specific identities, location references, verification/replacement state and relationships, or retire unused legacy inventory. Do not duplicate the cloud source/probe authority. |
| Audiobook asset/chapter inventory | SQLite `audiobook_assets`: chapter ordering/titles, chapter JSON, durations, asset state, acquisition references and location references. `modules/audiobooks/acquisition.ts:108`, `modules/audiobooks/store.ts:11`. | Separate asset metadata migration. Personal listening progress, bookmarks and follows are already cloud-backed. |
| Import checkpoints and adopted-file sidecars | `<worker root>/.novi-jobs/<id>.json` records hold import status, file identity, byte progress and diagnostics; `<media file>.novi.json` holds checksum/probe/import facts. `services/media-worker.mjs:275`, `:304`, `:783`. | Move durable checkpoint records to a scoped database store if retaining the import feature; reconcile sidecars with the cloud inventory. The main acquisition queue is already in Supabase and is distinct from these worker import records. |
| Prepared-download/export records | `<worker root>/.novi-downloads/<id>.json`: owner, filename, state, progress, size, timestamps and failure detail. `services/download-manager.mjs:13`, `:38`, `:95`. | Migrate server export-job metadata separately from its prepared file contents. The generic Supabase job queue does not currently replace these JSON records. |
| Conversion/subscription and session-resource records | SQLite `transcode_jobs`, `transcode_subscriptions`, and worker-only `playback_sessions` projections linking source handles and transcode jobs. `modules/playback/transcode-repository.ts:17`, `modules/playback/local-runtime-resources.ts:9`. | A data migration candidate for durable conversion state and resource associations. Active process handles remain ephemeral; do not treat old handles as portable live resources. Direct-play session authority is already Supabase. |
| Backup snapshot contents and storage identity | SQLite `backup_payloads` and `backup_storage_identity`. `modules/backups/payload-store.ts:3`. Backup history/checksums/verification metadata already use Supabase. | Contents need a deliberate backup-content storage/recovery design. File/object storage may suit snapshot payloads; do not confuse these local snapshots with a backup of authoritative Supabase data. |
| Browser-only preferences | Compatible-download preference in `app/downloads/downloads-view.tsx:26`; indexer selections in `app/indexer-manager.tsx:18`. | Optional account-data migration if these should follow the user across devices. Indexer selections remain explicitly device-private. Recent searches moved to authenticated Supabase account storage in Phase 11; old local search keys are no longer read or written. |
| Legacy local profile records | `novi:accounts:list:v1` and `novi:accounts:active:v1` in localStorage. `modules/accounts/client.ts:3`. Profile-management UI is the unconfigured-auth fallback; browse and acquisition still have callers of the local-account helper. Catalog search no longer calls it after Phase 11. | Prefer retiring/replacing remaining callers with authenticated identity rather than uploading disposable local profiles as new Supabase users. Real authentication/account authority already uses Supabase. |

## Additional persisted data with an existing cloud counterpart or local purpose

These belong in the inventory but should not automatically become additional
relational migration phases.

| Data | Current purpose and storage decision |
| --- | --- |
| Applied library roots and staging configuration | `.novi-jobs/library-roots.json` and `staging-path.json` are worker-local persisted copies (`services/media-worker.mjs:369`, `:404`, `:412`). User-facing layout/staging settings already use cloud configuration (`modules/library/settings.ts:26`). Reconcile or eliminate the copies if reducing local persistence; do not list application settings as wholly unmigrated. |
| Library scan snapshots | `.novi-jobs/library-index/<hash>.json` contains paths, sizes, modification times, warnings and scan timestamps (`services/library-index.mjs:51`). Rebuildable file-index cache. It can be regenerated or replaced by cloud inventory rather than imported as a second authority. |
| Process/service logs | Rolling service logs and redirected development logs remain files; Windows service configuration is `installer/windows/Novi.Service.xml:16`. Structured application activity and playback diagnostics are already Supabase-backed. Raw log retention/storage is a separate file-data decision. |
| Browser download list | `novi:device-downloads:v1:<user>` stores the device's requested transfers, targets and export status (`app/downloads/store.ts:3`). Optional cloud download history could be added, but a completed file on one device must not appear downloaded on another. |
| Browser device identity | `novi-device-installation-id` (`app/client-device.ts:1`). Keep a per-installation identity locally; its registration/capability record is already in Supabase. |
| Video/audio progress caches and unsent outboxes | `app/playback-history.ts`, `app/listening-progress.ts`, `public/offline-core.js`, `public/offline-sync.js`. Cloud-backed data cached for offline use; unacknowledged edits are queued until sync. Preserve this resilience rather than replacing it with cloud-only reads. |
| Offline identity, local-file matching and player shell | Offline profile/fingerprints/resume mappings in localStorage and the offline shell in CacheStorage (`public/offline-player.js`, `public/offline-core.js`, `public/offline-sw.js`). Some local-file mappings are device-specific; shell/history libraries are derived caches. No IndexedDB usage was found. |
| Per-tab session hints | LAN-banner dismissal and offline-navigation retry state in sessionStorage (`app/connection-status.tsx`, `public/offline-recovery.js`). Transient device UI state; no central data store needed. |
| Media/download/generated file contents | Optional imported media, staging fragments, prepared export files and HLS segments are file data. These paths exist in code; this does not mean current TorBox direct playback saves the movie locally. Any content relocation is an explicit file/object-storage decision, separate from metadata and compute hosting. |
| Deployment configuration and bootstrap secrets | Environment files hold Supabase bootstrap credentials, server identity/encryption keys and worker addressing/authentication. These intentionally bootstrap cloud storage and belong in deployment secret/configuration management. Do not upload them as ordinary application records. |

The download helper exposes an OPFS directory, but current callers only use it
for removal; no active OPFS media writer was found. Actual browser-managed
downloads should not be described as files stored in Supabase or an active OPFS
media library. Provider and probe Maps are process-memory caches, not persistent
local database stores. TheTVDB also has an optional runtime edge-cache adapter;
it is rebuildable metadata cache, not catalog authority.
The current standalone subtitle extraction path returns FFmpeg stdout directly
(`services/media-worker.mjs:517`); no server subtitle-file writer was found there.
Its response can be cached by the browser, which is a separate device cache.

## Installation evidence

Read-only inspection of the current Wrangler development SQLite database found:

- `media_assets`, `media_files`, `media_streams`, `audiobook_assets`: **0 rows**.
  There is no local media inventory to carry over from this checked database.
- `backup_payloads`: **1 row**; `backup_storage_identity`: **1 row**.
- `transcode_jobs`: **20 rows**; `transcode_subscriptions`: **46 rows**.
  Their presence alone does not imply active conversion jobs.
- `library_files` and `trickplay_sets`: **0 rows** and no active application
  writers found outside schema setup. Treat them as unused schema, not unfinished
  live data migrations.
- Local job/task history still contains **308,157 rows in each table**, with
  newest creation timestamps on 2026-10-17 before the current cloud cutover.
  Current job/task repositories select Supabase first. This is old data to review
  for cleanup, not evidence that the job queue still needs migration.
- Other old local settings, catalog/source/metadata, progress, device, activity,
  event and backup rows remain. Retained copies are not synchronized authorities.
  Worker identity projections can still be written when legacy imports/conversions
  need local associations; inspect those dependencies before deleting tables.

At the library root resolved from this installation's deployment environment,
read-only checks found zero import/export JSON files, one library-index snapshot,
and no persisted roots/staging JSON files. These are point-in-time observations,
not claims about another installation or a future feature invocation. Browser
findings trace active code paths; browser values on every device were not read.

## Suggested storage-only sequence

Decision update, 2026-10-18: local-library inventory and trickplay remain deferred
capabilities within Novi. Their draft schemas stay unchanged. The next recommended
small phase was authenticated-account ownership and Supabase storage of recent
searches, now completed in Phase 11; device-private preferences and offline queues remain local. See the
[migration roadmap](../cloud-migration/cloud-migration.md#deferred-local-library-features--decision-2026-10-18).
The broader candidates below remain a backlog rather than an immediate execution order.

1. Decide whether legacy video/audiobook inventory and import/export features
   remain supported. If yes, migrate their durable metadata/checkpoints in small
   phases; otherwise remove their persistence deliberately in a separate change.
2. Migrate conversion/subscription/resource metadata if it should be centrally
   retained, while leaving execution where it is.
3. Retire legacy local-account helper dependencies; optionally add account-scoped
   recent searches/preferences if cross-device synchronization is wanted.
4. Design backup-content storage and recovery for authoritative Supabase data.
5. Review old local copies and rebuildable caches for cleanup after dependencies
   are covered. This audit authorizes no deletion and performs none.

No changes to processing or Vercel deployment are required to prepare this data
backlog. Browser offline caches, device identity and device file records continue
to have local purposes even after server data migration is complete.
