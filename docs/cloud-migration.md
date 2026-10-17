# Cloud migration

Branch: `cloud-migration`, based on `main`.

## Installation status — 2026-10-17

Phase 1 is active on this installation. The server configuration SQL migration
was applied to the configured Novi Supabase project. The ignored `.env.local`
now selects `NOVI_CONFIGURATION_STORE=supabase`, and the web process was restarted.
The owner confirmed that existing local application records are disposable test
data. No history/catalog import or local database deletion was performed.

Four operational runtime settings were initialized in Supabase: TheTVDB and
TorBox credentials, the public application URL, and the invitation sender.
Only the TorBox credential needed recovery from the old encrypted local settings;
other values came from the deployment environment. Old test preferences were
not imported. Supabase bootstrap credentials and server identity remain in the
deployment environment.

Live verification confirmed encrypted credential storage, successful fresh-process
cloud hydration without a local database binding, connected TorBox health,
HTTP 200 from the running authentication-configuration endpoint, and HTTP 401
from a protected endpoint without a session. Hosted PostgreSQL reports RLS
enabled with no table read privilege for `anon` or `authenticated`; a real
publishable-key read was denied with PostgreSQL code `42501`. The media worker
continued calling acquisition/task endpoints successfully after the restart.

Catalog/source/job storage and media files still use the local paths described
under Remaining phases. This settings cutover is not a complete cloud deployment.

## Phase 1: application settings

`NOVI_CONFIGURATION_STORE=supabase` makes Supabase authoritative for encrypted
provider/invitation settings, library layout/staging/retention-default/concurrency,
playback settings, direct TorBox delivery preference, and connection preferences.
Local mode remains the default until the migration is applied and data is imported.
Cloud outages fail the operation; they never redirect writes to SQLite.

The `novi_server_configuration` table is scoped by a stable `NOVI_SERVER_ID`.
Only the server's secret/service-role key can read or write it. Signed-in browser
accounts cannot read the table or invoke its write/import functions. Runtime
credentials keep their existing AES-GCM encryption. Copy the original encryption
key to every deployment using these records; do not generate a replacement key.

These bootstrap values must remain in deployment secrets/environment:

- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`)
- `NOVI_OWNER_EMAIL`
- `NOVI_SERVER_ID`
- `NOVI_CONFIG_ENCRYPTION_KEY`

They cannot be edited through Setup in cloud mode. Their old encrypted SQLite
copies are deliberately excluded from imports. Copy their effective values from
the existing deployment before cutover. `NOVI_MEDIA_WORKER_TOKEN` and worker
addresses remain deployment configuration as well.

### Migrate an existing standalone installation

For a fresh start with disposable test data, skip the importer: apply the SQL,
supply the bootstrap environment, initialize operational provider settings, and
enable cloud mode. Only import old preferences if they are wanted. The following
procedure covers installations that need to preserve their settings.

1. Back up the local database and its encryption key. Stop settings edits during
   the import/cutover window; keep a single authoritative deployment.
2. Apply `supabase/migrations/202610170001_server_configuration.sql` using the
   Supabase SQL Editor for the existing project. This does not change personal
   data tables. Verify service-role-only access in the hosted project.
3. Set the bootstrap environment values above, keeping the same server ID,
   account project, owner and encryption key. Values currently saved only in
   Setup must be supplied in the environment before enabling cloud mode.
4. Run a read-only dry run (Node 22.13+):

   ```powershell
   node --env-file-if-exists=.env --env-file-if-exists=.env.local scripts/migrate-server-configuration.mjs
   ```

   Use `--database PATH` for a non-default SQLite file. This script reads the
   standalone `.novi/novi.sqlite3` database; it does not discover or modify
   Wrangler development databases. All eligible encrypted records must decrypt
   before any upload. It prints counts, never credentials.

5. Add `--apply` to import. The import is atomic, preserves timestamps and never
   overwrites existing cloud settings. Repeating it safely skips existing rows.
   Do not edit settings between import and cutover, or newer local values could
   be skipped by the insert-only import.
6. Set `NOVI_CONFIGURATION_STORE=supabase`, restart the deployment, and verify
   Setup, direct-streaming preference, playback, library and connection settings.
   Test a second instance and a restart. Runtime credentials refresh across
   instances within ten seconds; other migrated settings read Supabase directly.

Cloud updates do not update the old SQLite settings. Switching back to local
mode uses that old snapshot, so reverting after cloud edits needs a deliberate
export/reconciliation. Existing Novi local backup/restore covers only local
data and does not back up or restore cloud settings. Back up Supabase separately.
Connection URLs and library paths can still refer to the old machine; review
them when moving hosts. Moving a path string does not move its files.

## Remaining phases

Catalog/source records remain local in this first phase. Move their authority
together: library items, external IDs, metadata provenance, media sources,
stream/probe facts, and the legacy asset/file projections. Writers include
canonical backfill, transient TorBox registration, metadata updates, acquisition,
inventory and playback. Replacing only the read repositories would leave new
sources and resume sessions inconsistent.

Next migrate indexer configurations/priorities, search profiles/assignments and
per-title retention policies. Then migrate acquisition/job queues, devices,
sessions, events, activity and backup metadata with transactional claims and
server/account isolation. These are not redirected by Phase 1.

Library files, staging media, worker job files, subtitle caches and converted
segments still use disk. Browser offline caches/outboxes stay on each device.
Supabase persistence does not execute FFprobe/FFmpeg or eliminate the worker.

## Verification

SQL tests execute PostgreSQL permissions, rollback and import behavior in PGlite.
Repository tests cover encrypted runtime hydration, cross-instance refresh,
bootstrap protection, scoped cloud requests, failure behavior and local fallback
mode. These are isolated tests, not proof of a hosted migration or live playback.
