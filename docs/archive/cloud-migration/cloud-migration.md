# Cloud migration

Branch: `cloud-migration`, based on `main`.

## Manual legacy polling purge — 2026-10-19

The owner-authorized [one-time purge](../retention/legacy-polling-purge-2026-10-19.md) removed
4,936 old polling jobs and 4,936 attached history rows, approximately 6.43 MB of
compact record JSON. Current inventory is 23 jobs and 23 history rows. A fresh
recovery restore passed before deletion; retained operational and personal
payload comparisons passed afterward. Resume/history/watch time are intact.
No runtime, schema, schedule or automatic-retention control changed. The review
below is a historical pre-purge snapshot, superseded for current inventory.

## Recovery/impact refresh — 2026-10-19

The [dated review](../retention/retention-recovery-impact-2026-10-19.md) confirms zero current
operational/resume candidates and unchanged scopes/cascades/controls. Fresh scoped
operational and personal exports passed full-payload isolated restore drills and
match the final R24 data. No hosted mutation or runtime change was performed.
The earliest current non-playback seven-day age hold can clear October 24;
that is not a deletion guarantee. Review fresh impact/recovery before the first
nonempty purge; the report records exact coverage and restoration limits.

## R24 verification complete; R25 statistics delivered — 2026-10-19

The [final R24 review](../retention/retention-r24-verification-2026-10-18.md) confirms the
scheduled run, owner playback, clean technical-session end and preserved history,
resume and watch coverage. Overnight growth was four scheduled job/history pairs
and 21 playback diagnostics, with no new failed/retry jobs. Fresh isolated restore
drills pass; the standing recovery/impact requirement remains before a nonempty
production purge, which has not occurred because there are no candidates.

[Watch Statistics](../../personal-data/watch-statistics.md) now presents lifetime measured time and a
basic date-filtered timeline using the existing account API. Users can save their
IANA time zone; Watch History honors it too. Resume preference independence,
account isolation, error/retry and desktop/mobile layouts are verified. No new
schema, job/polling loop or retention-control change was added. R01-R25 are complete
for these reviewed scopes; excluded playback/acquisition/bridge cleanup is not
implicitly released, and Vercel/worker hosting remains separate work.

## R24 verification started — 2026-10-18

The same-key R23 validation replay queued/executed nothing. A distinct bounded
live application maintenance pass completed with zero deletion/expiry. All prior
operational and all personal payloads match the R23 baseline; growth is exactly
that validation job and history row (1,442 compact JSON bytes). No failed/retry
jobs were added. Fresh recovery restoration and 74 focused checks pass.
No runtime/control/policy change was needed. See the
[dated evidence and remaining checklist](../retention/retention-r24-verification-2026-10-18.md).
The October 19 08:00 America/New_York bucket subsequently completed at 08:11
with one attempt, no errors and zero deletions/expiries; the owner confirmed
playback working. The October 19 final review above subsequently closed the
remaining preservation and overnight-growth checks. These observations do not
establish long-term daily growth.

## R23 bounded retention rollout — 2026-10-18

The owner selected both operational cleanup and optional finite-policy resume
expiry. Both app and owner database controls are enabled; the existing twice-daily
`activity.prune` task runs one 100-total-row operational batch and one 100-position
resume batch, with one attempt and no drain/retry loop. No extra poll/task was
added. Never and all excluded playback/acquisition/bridge data remain protected.
The first live application pass matched the refreshed preview: zero removals.
All prior job/history payloads and all personal payloads remained identical;
only that pass's own job/history were added. All 964 tests, build, types and lint
pass. See [rollout and rollback evidence](../retention/retention-r23-rollout-2026-10-18.md).
R24 repeat/scheduled-run and playback verification remains pending. The following
R22 section describes the earlier review snapshot and disabled controls then.

## R22 scope and recovery review — 2026-10-18

The [dated release review](../retention/retention-release-review-2026-10-18.md) separates
operational jobs/activity/events from personal resume expiry. A fresh hosted
snapshot found zero candidates: all 22,312 jobs, 22,194 history rows, 266 activity
records and eight progress records are protected. Events/receipts are empty;
14 catalog bridges and 17 technical sessions remain excluded. Never is still the
account default, with no finite accounts or expiry markers.

Private scoped operational and personal exports were restored only into isolated
PostgreSQL, with matching full payloads, FKs and checks. The operational export is
paged, not a transaction-consistent database backup; personal export is a single
statement. The helper has no hosted restore/deletion mode. All 28 focused checks
and scoped lint pass. No runtime/schema/control/scheduler change or deletion was
made; both execution flags and database controls remain off. R23 must explicitly
approve the proposed scope/budget and refresh preview/recovery coverage.

## Resume preferences and expiry R18-R21 — 2026-10-18

Migration 025 adds Never-by-default account preferences, custom 1–3650-day
validation, the User Settings control, position-free per-title generations and a
bounded internal executor. Stale video/audio/offline uploads cannot restore an
expired position, including direct REST writes with newer client timestamps.
Device reconciliation removes old offsets while retaining history/watch-time
delivery. Actual-viewing anchors, unknown/active holds and competing-writer locks
protect legitimate current playback. Completed state survives offset clearing.

The full suite passed 959 tests, including production build; final expanded audio
race checks passed all 33 focused regressions. Types/scoped lint and synthetic
desktop/mobile preference save/reload pass. Hosted forced RLS, browser restrictions,
zero expiry markers and the false control were verified. No executor was called
and no hosted position was deleted. See [rules and release limits](../../personal-data/resume-expiry.md).
R22/R23 scope/recovery review and explicit enablement remain outstanding.

## Measured watch time R14-R17 — 2026-10-18

Migration 024 adds compact daily playback intervals, authenticated atomic
ingestion, union-based account/title/viewing totals and local-date timelines.
The existing video/audio/matched offline players measure confirmed elapsed time
and preserve sealed contributions separately from resume snapshots. Retries and
overlaps count once; manual marks/offsets/old history do not invent watch time.
Saved IANA-zone grouping defaults to America/New_York and handles DST changes.

Hosted forced RLS, restricted mutations, overlap accounting and disabled retention
controls are verified. The full suite passed 950 tests; final refinements passed
a new build, focused regressions, TypeScript and scoped lint (see the task ledger).
The owner confirmed cross-device playback before this phase; measured-time live
verification remains a follow-up. No cleanup/expiry change or new idle job was added.
See [measurement rules, API and limits](../../personal-data/measured-watch-time.md). The statistics
interface remains R25.

## Durable viewing history R11-R13 — 2026-10-18

Migrations 022/023 add account-owned viewing records, authenticated idempotent
recording and keyset reads. Web video, audiobook and matched offline playback
record separate history without positions or inferred watch time. Offline history
delivery is independent of latest resume merging. The history page now loads
older pages from Supabase rather than a 500-item browser snapshot.

Old progress remains intact; no historical viewings are inferred/imported. RLS and
permissions are verified, 36 focused checks pass, and desktop/mobile component
pagination was verified using synthetic data. No cleanup/expiry control changes.
See [implementation and verification](../../personal-data/durable-viewing-history.md); actual-time
contributions and totals are now delivered in R14-R17 above.

## Retention R08-R10 — 2026-10-18

Migrations 019-021 add event/receipt eligibility, database-observed acquisition
terminal timestamps, shared predicates and a bounded internal executor for
jobs/activity/events. Acquisition asset/backfill dependencies remain unproven and
protect every otherwise-old terminal queue record. Legacy timestamps are not
backfilled; catalog bridges and playback sessions remain held.

The executor's app flag and owner-only database category controls are off. It has
no HTTP endpoint or scheduler; no live batch/purge was invoked. Hosted preview,
58 focused tests, TypeScript, scoped lint and production build pass. See the
[contract, limits and evidence](../../personal-data/retention-preview.md). R22/R23 review is still
required before any enablement; acquisition deletion needs a separate dependency
bridge and executor delivery.

## Retention R06-R07 — 2026-10-18

Migration 018 is installed and verified. The existing admin preview now evaluates
job/history and severity-based activity eligibility, including failure evidence,
playback, replay and logical-reference holds. The hosted snapshot returned zero
candidates; all other categories remain unevaluated/protected. See the
[current preview contract and evidence](../../personal-data/retention-preview.md). No deletion
executor, shorter live cutoff or new background task was enabled.

## Retention R04-R05 — 2026-10-18

[Viewing decisions](../../personal-data/viewing-policy-decisions.md) are recorded, including permanent
resume retention by default with optional expiry and overlap-once account totals.
Migration 017 adds a service-only aggregate inventory RPC, verified in Supabase.
The admin GET preview returns counts/ranges and policy metadata with every row
protected and eligibility unknown. See the [preview contract](../../personal-data/retention-preview.md).
No new retention policy, resume expiry or historical purge is enabled.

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

The catalog, source/job, device/session, policy, event, activity and backup metadata cutovers below
are also active. Novi still requires its local file inventory, worker runtime
associations, process log files and media-worker services.

## Phase 11: account-scoped recent searches — active 2026-10-18

Migration `202610180013_recent_searches.sql` is applied to the hosted project.
`novi_recent_searches` stores at most eight recent queries per authenticated
Supabase account. RLS isolates reads by `auth.uid()`; anonymous access and direct
browser table writes are denied. The authenticated mutation RPC derives its
owner from the JWT, serializes per-account changes and atomically adds/removes a
single normalized query. It deduplicates case-insensitively and advances server
timestamps monotonically so rapid saves have a defined order.

`/api/v1/search-history` uses the authenticated user's client and RLS, without
SQLite or a service-role key. Mutations require an expected account ID and reject
account changes before storage access. Catalog search no longer uses local
profiles or localStorage for its recent queries. Old browser test history is
neither imported nor read as a fallback. Other local-profile callers are outside
this phase and remain listed in the storage audit.

The panel loads history on opening and refreshes when the tab regains focus or
visibility. Changes on another device appear on that next refresh; this phase
does not introduce continuous polling or realtime subscriptions. Requests are
serialized, late responses are ignored after an account refresh, and account
changes clear old history. Loading/save/error feedback and reload support leave
catalog searching available even when history storage is unavailable. Failed
writes are not acknowledged as saved and have no persistent browser outbox.
Device identity, offline playback queues and device-private preferences are unchanged.

Validation: production build, TypeScript, scoped ESLint and all 885 regression
tests pass. PostgreSQL tests cover ownership, bounded history, case normalization,
removal and denied direct writes. Compiled API tests verify cookie/JWT access,
rejection of changed/spoofed owners and sanitized cloud failures. Client tests
cover queued writes and stale-account responses. Hosted save/remove and
cross-account checks passed in a transaction that rolled back all test searches;
RLS/forced RLS, owner-only RPC access and anonymous denial were confirmed.
Desktop/mobile UI checks covered ready, loading, failure and forgetting a query.

## Phase 10: household discovery statistics — active 2026-10-18

Migration `202610180012_household_plays.sql` adds a service-role-only aggregate
over existing Supabase personal playback progress. With
`NOVI_CONFIGURATION_STORE=supabase`, discovery reads this aggregate even when
SQLite is absent. No new table, imported history or duplicate progress store is
created. The function is active in the hosted project; no new environment switch
is needed on this installation.

Counts retain the previous semantics: each saved account/title/episode progress
row contributes once, using its latest watched timestamp, rather than counting
every playback session or heartbeat. The current window is the last 14 days;
the previous window is the preceding 14 days. Exact boundaries and future-dated
rows match the existing calculation. SQL aggregation avoids REST row limits.

Membership comes from trusted Auth app metadata matching this server ID and
`novi_access=true`, plus the configured owner email, consistent with Novi owner
access. User-editable metadata grants no membership. Soft-deleted accounts and
currently banned accounts are excluded. Since personal progress is account-scoped,
counts reflect current household membership, not a historical server assignment.
Only title keys and counts leave the function; account IDs, URLs and histories
are not returned. Browser roles cannot execute it or choose a household.

The optional ranking signal degrades to empty counts on cloud errors, without
reading stale SQLite records or blocking provider discovery. Local configuration
mode retains its existing SQLite calculation. Hosted read-only verification found
eight current titles, matched the application result without SQLite, confirmed an
unrelated household was empty and confirmed publishable-key denial. Existing
progress data was unchanged. Worker execution and deployment are outside this phase.
Production build, scoped ESLint and all 874 regression tests pass, including real
PostgreSQL permission, isolation, boundary, revocation and row-limit checks.

## Phase 9: remove SQLite requirements from direct playback — 2026-10-18

With configuration, catalog, source and playback stores set to Supabase,
TorBox registration and watch resolution no longer initialize SQLite or write
local catalog/source identities. Catalog/source repositories, device registration
and direct-session create/start/heartbeat/stop/token/URL renewal accept an absent
local database binding. Resume still validates the saved title, exact source and
authenticated device against cloud records. Missing local storage never permits
a cloud outage to fall back to old records.

Direct-selection and watch-resolution settings are read from the configured
store even without SQLite; the cloud direct-streaming toggle is no longer
silently ignored. Selection diagnostics also use cloud activity storage without
a local binding. Existing FFprobe inspection, codec/audio/HDR checks and temporary
worker handle cleanup are unchanged. Inspection still needs the media worker.
This phase migrates storage dependencies, not worker execution or deployment.

Novi conversion/delivery still requires worker-local storage and reports a 503
when it is absent. Imported assets retain their worker-local identity links.
Existing SQLite files/records are neither deleted nor imported. No new SQL
migration or environment switch is needed for this phase. Hosting Novi on Vercel
or another provider is a separate project.

Verification includes PostgreSQL-backed repository tests with no database
binding, route tests for cloud selection/resolution/resume/session lifecycle,
compatibility rejection and sanitized outage responses, plus read-only checks
against existing hosted catalog/source/device/direct-session records. These do
not substitute for a fresh mobile-to-desktop playback test.

## Phase 8: backup metadata — active 2026-10-17

`NOVI_BACKUP_STORE=supabase` makes `novi_backup_metadata` authoritative for
backup history, format, checksum, byte count, creator, reason, verification state
and storage scope. RLS and service-role-only RPCs protect this table. Backup APIs
remain administrator-only; listing/getting metadata requires no local database.
Cloud outages return sanitized 503 responses and never consult old local backups.

Snapshot contents are not uploaded in this phase. They remain in the creating
worker's local `backup_payloads` table, scoped by server and an opaque storage
identity held in `backup_storage_identity`. These local tables contain content
and its storage association, without a second authoritative backup history.
Keep that identity with its contents when moving the payload database; independent
worker databases generate different identities. Cloud metadata contains no local
paths, download URLs, provider credentials or snapshot table contents.

Creation persists snapshot contents before publishing metadata. If cloud
registration fails or its response is lost, local contents remain: the remote
transaction might have committed. Retries under the same metadata ID are
idempotent and cannot change its checksum/storage association. A failed request
can leave an unlisted local payload; automatic orphan deletion is deliberately
outside this phase. Payloads are not a backup of authoritative Supabase stores;
their manifest declares the cloud exclusions, now including BACKUP metadata.

Downloads compare local contents against the cloud checksum. An instance without
the matching payload reports `backup_payload_unavailable` (409); it does not mark
the backup corrupt. Verification updates only the existing matching cloud row
and cannot resurrect pruned metadata. Checksum mismatches still mark corrupt.
Restore remains blocked while cloud stores are active, pending an explicit
Supabase/worker reconciliation workflow.

Scheduled backup creation retains the existing retention behavior, now scoped
per worker storage identity. PostgreSQL coordinates registration/pruning and
returns the exact removed metadata IDs. Only then does that worker remove the
matching payload rows. Another worker's or server's backups remain untouched.
An interrupted payload cleanup can leave harmless unlisted content; it never
deletes retained content based on an unconfirmed cloud operation.

### Backup metadata cutover

1. Apply `supabase/migrations/202610170011_backup_metadata.sql`.
2. Stop the web process, set `NOVI_BACKUP_STORE=supabase`, and restart with the
   same Supabase project/server identity. The normal local schema initializer
   adds the payload/identity tables on the worker.
3. Old local backups on this test installation are disposable and are neither
   imported nor deleted. Other installations must explicitly migrate metadata
   and associated contents if retaining their backup history. Do not enable the
   cloud mode and expect old local backup rows to appear automatically.
4. Verify create/list/download/checksum on the creating worker, metadata reads
   on another instance, missing-payload behavior, denied browser access and
   administrator authentication. Test retention only with isolated fixtures;
   do not manually force a production cleanup as a verification step.

Back up Supabase separately. Raw process logs, local worker inventory/runtime
resources, snapshot contents and browser offline data remain outside this phase.

This installation applied migration 011, enabled cloud backup metadata and
restarted the web process. A real worker-local snapshot was created and retained
with cloud metadata, then downloaded and checksum-verified. Metadata reads without
a local database passed; missing contents did not change verification state.
Hosted browser-role reads/RPCs were denied and all backup APIs rejected
unauthenticated requests. Retention was verified only against a temporary
database and server scope; no production cleanup was manually forced. The 10
old local backup rows were unchanged. Production build, all 863 tests and scoped
ESLint passed. Temporary verification metadata and payload files were removed;
the actual verified worker snapshot remains available.

## Phase 7: activity history and playback diagnostics — active 2026-10-17

`NOVI_ACTIVITY_STORE=supabase` makes `novi_activity_records` authoritative for
activity history, playback-selection/opening failures, client playback diagnostics
and artifact-response diagnostics. Cloud playback mode is required. Records are
server-scoped, with RLS enabled and service-role-only table/RPC access. The activity
API remains administrator-only; diagnostic uploads resolve the authenticated
account's session before writing. Session/account/device/item associations are
also checked by the diagnostic RPC, including all records in a batch before any
insert. Activity history intentionally has no foreign keys that would erase its
evidence when a catalog item, session or job is removed later.

Client diagnostics retain the 200-record session budget and artifact diagnostics
retain the 30-record budget. PostgreSQL locks serialize per-session/category
budget checks across web instances. Fast initial artifact responses are recorded
once per event type, while slow/error responses remain eligible within the budget.
Diagnostic batches are transactional. Delivery-side diagnostics remain best effort
and never interrupt media responses. Client diagnostic storage outages return a
sanitized 503 response, without using local activity tables as fallback.

Nested sensitive detail keys are redacted both before upload and in the database
RPC, with bounded recursion. Existing media-fact validation, payload limits and
URL/token exclusions remain in place. General activity writes preserve the event
consumer's stable identity and duplicate handling. Event delivery retries a failed
activity consumer without acknowledging it prematurely.

The existing `activity.prune` job now applies the 90-day retention policy to the
selected activity store. Admin listing preserves severity/category filters and
bounded result limits; internal session/account filters support diagnostic review.
Local backups exclude ACTIVITY authority alongside the other cloud stores.

### Activity cutover

1. Apply `supabase/migrations/202610170010_activity_diagnostics.sql` after the
   cloud playback-session migration (006). It is rerunnable without deleting data.
2. Stop the web process before changing storage authority. Old local activity and
   diagnostic records on this installation are disposable test data; they are not
   imported or deleted. Other installations must export/import any history they
   want to retain before cutover. Old acknowledged events are not replayed merely
   because the activity store changes.
3. Set `NOVI_ACTIVITY_STORE=supabase`, keep the same server identity and restart.
   Verify live diagnostic writes, the event activity consumer, administrator and
   session ownership checks, retention and denied browser table/RPC access.
   Do not revert to local authority after cloud writes without reconciliation.

Console/web-process log files, media-worker output and diagnostic state attached
to local transcode processes remain on their worker host. This phase moves durable
application activity and playback observations; it does not upload raw log files,
move media artifacts or replace deployment logging/monitoring.

This installation applied migration 010, enabled cloud activity authority and
restarted the web process. Hosted checks verified activity writes/filters,
session ownership, duplicate handling, nested redaction, event-consumer
idempotency and denied publishable-key table/RPC access without SQLite activity
access. Retention was verified against temporary records on a separate server
scope. Automatic approval review rejected manually forcing the real server's
retention job because it could delete older records beyond the test fixture;
that optional production cleanup was not run.

The running task worker published a dedicated event and saved its activity and
consumer acknowledgement in Supabase. Verification cloud records were removed
afterward. Local activity stayed at 1165 rows and local event/consumer tables
stayed at 28 rows each. Authentication configuration and worker ticks returned
200; unauthenticated activity/diagnostic APIs returned 401. The production build
and 850-test full suite passed, followed by passing final focused checks including
an additional local-mode diagnostic regression.

## Phase 6: event delivery and streams — active 2026-10-17

`NOVI_EVENT_STORE=supabase` selects `novi_event_outbox` and
`novi_event_consumers` as the sole delivery authority. Cloud catalog mode is
required. Event insertion is idempotent by server/event ID and rejects changed
payloads under the same ID. Tables use RLS and service-role-only access; browser
roles cannot call the delivery or event-stream functions directly.

Catalog metadata changes still atomically record their event in the catalog
transaction. A PostgreSQL bridge now inserts that event into the general outbox
and acknowledges the catalog record in one transaction. A failed handoff stays
pending for `events.dispatch`; it never writes SQLite in cloud event mode.
Local `commitWithEvent` batches are explicitly rejected in cloud mode rather
than pretending that local statements and a remote event share a transaction.

Dispatch claims one event at a time using locked rows, a random claim token and
a two-minute lease, renewed every thirty seconds during handlers. Expired claims
are recoverable; stale tokens cannot acknowledge consumers, publish or reschedule.
Each consumer's durable acknowledgement survives retries of another consumer.
Failures use bounded exponential backoff and dead-letter after ten failures;
stored failure messages exclude handler/provider details. Handler side effects
remain at least once across a crash between execution and acknowledgement, so
consumers must be idempotent. The existing local activity consumer uses a stable
event-based identity to prevent duplicate local entries after such a crash.

Authenticated event streams read the cloud outbox with server/account/admin
audience filtering before pagination and retain payload redaction. Insertion
sequence cursors handle equal or delayed event timestamps. Per-server insertion
locking preserves cursor order through transaction commit. Slow stream polls do
not overlap or enqueue after a connection closes. This uses the existing Novi
SSE endpoint; it does not expose Supabase Realtime or direct browser table access.

### Event cutover

1. Apply `supabase/migrations/202610170009_event_outbox.sql` after migration 002.
   It is rerunnable without discarding events or consumer acknowledgements.
2. Pause event producers/dispatch by stopping the web process. This installation's
   old local event history is disposable test data and is neither imported nor
   deleted. Other installations must drain or explicitly reconcile pending local
   work before switching; published catalog events already acknowledged to local
   storage are not replayed automatically.
3. Set `NOVI_EVENT_STORE=supabase`, retain the same server identity, and restart.
   Verify cloud enqueue/dispatch/replay and browser-role denial. Existing local
   event cursors restart against the cloud stream if their IDs are absent there.
   Do not switch back after cloud writes without reconciliation.

Activity records, diagnostic files and the activity consumer's storage remain
local. Event execution still needs the existing task runner; Supabase persistence
alone does not schedule or run handlers. Local backups identify EVENT as an
excluded cloud store; back up Supabase separately.
Phase 7 above subsequently moves activity and persisted playback diagnostics.

This installation applied migration 009 and restarted the web process with cloud
event authority enabled. Hosted verification confirmed idempotent insertion,
expired-lease recovery, stale-token rejection, per-consumer retry preservation,
account-filtered replay, payload redaction and denied publishable-key table/RPC
access. An isolated verification server's event records were removed afterward.
A dedicated event on the actual server passed through catalog handoff, the live
task runner and the existing activity consumer, with cloud publication and consumer
acknowledgement verified. Its temporary cloud event records were then removed.
The old local outbox/consumer counts stayed at 28 each. Authentication configuration,
acquisition ticks and task ticks returned HTTP 200; unauthenticated SSE returned
401. The production build, all 837 tests and scoped ESLint passed.

## Phase 5: indexers, search profiles and retention — active 2026-10-17

`NOVI_POLICY_STORE=supabase` makes five server-scoped tables authoritative:
`novi_indexer_configurations`, `novi_native_indexer_settings`,
`novi_search_profiles`, `novi_user_search_profiles` and `novi_retention_policies`.
RLS is enabled and direct table/RPC access is restricted to the server role.
Application APIs retain their authentication and administrator requirements.

Connected Torznab/Newznab credentials retain their AES-GCM encryption with the
same deployment encryption key. Sanitized API listings never include keys or
URL credentials. Credential-bearing query parameters, embedded userinfo and URL
fragments are rejected. Indexer enable changes preserve saved priorities.
Cloud mode ignores `NOVI_INDEXERS_JSON`; settings must be imported or saved
explicitly, so a deleted or disabled cloud provider cannot reappear from an
environment fallback. Built-in provider defaults apply only after a successful
cloud settings read. Outages never silently enable defaults or read old SQLite
records.

Compact/Balanced/Cinema weights seed insert-only and retain edited weights and
versions. Multi-profile changes are atomic. Legacy account assignments remain
fallbacks for accounts without saved streaming metadata; primary account choices
stay in Supabase user metadata, and the obsolete assignment API stays disabled.
Retention keeps title/season uniqueness and season-over-title precedence. Both
HTTP policy edits and background acquisition reconciliation use cloud policies;
an unavailable immediate queue does not lose a successfully saved policy.

### Policy cutover

1. Apply `202610170007_indexer_policies.sql` and
   `202610170008_search_retention_policies.sql` from `supabase/migrations/`.
2. Pause settings edits and the web process during cutover. To preserve existing
   profile weights, run the following before any cloud profile reads seed defaults:

   ```powershell
   node --env-file-if-exists=.env.local scripts/seed-cloud-search-profiles.mjs --database PATH
   ```

   Inspect the count, then add `--apply`. The importer requires empty cloud
   profiles, validates weights and copies their names/weights/versions only.
   It preserves local data and copies no credentials, assignments or retention
   policies. Other installations must explicitly reconcile any existing connected
   providers, native overrides, legacy assignments and retention policies before
   enabling cloud authority. The service-only insert APIs and import RPCs can be
   used for that migration; never copy plaintext credentials into SQL.
3. Retain the same project, server ID and `NOVI_CONFIG_ENCRYPTION_KEY`; set
   `NOVI_POLICY_STORE=supabase` and restart Novi. Do not switch back after cloud
   edits without reconciliation. Local backups exclude cloud policy authority.

This installation preserved three profiles, including custom Compact and Balanced
weights. It had no connected/env indexers, native overrides, assignments or
retention records to import; eight built-in providers retain their defaults.
Live verification exercised encrypted credential save/read/toggle/removal, legacy
assignment resolution and retention save/read using a database binding that throws
on any local access. Dedicated validation records were removed afterward. Browser
reads were denied on all five tables. Fresh-process cloud reads and worker tick
endpoints passed after restart, while local policy table counts stayed unchanged.

## Phase 4: devices and playback sessions — active 2026-10-17

`NOVI_PLAYBACK_STORE=supabase` makes `novi_devices` and
`novi_playback_sessions` authoritative. Cloud catalog and source modes are
required. Devices are scoped by server, account and device ID; sessions reference
that account's device and a matching cloud source/catalog item. RLS is enabled
and only the server role may access these tables or mutation functions.

Registration/capabilities, LAN/public observations, device lists/revocation,
session creation, state, positions, heartbeat sequence, signing-token revisions,
admin summaries, expiry and their durable metrics now use Supabase. Storage
outages return safe errors and never redirect these operations to local tables.
PostgreSQL locks coordinate device revocation and session mutations. Terminal
sessions cannot be resurrected, stale heartbeats cannot overwrite newer state,
and newer heartbeats can deliberately seek backward. Expiry returns exactly the
sessions it changed so a racing fresh heartbeat does not lose its worker resources.

Revocation stops active sessions and invalidates their Novi token operations;
routine background registration cannot undo it. Direct TorBox URLs already
issued to a browser remain governed by TorBox's expiry. Keep the same playback
signing secret across web instances: `NOVI_PLAYBACK_TOKEN_SECRET`, or the existing
`NOVI_MEDIA_WORKER_TOKEN` fallback. Bootstrap connection values and the encryption
key remain deployment configuration.

Worker source handles, transcode jobs/subscriptions and process execution remain
local. Direct-play device/session repository calls require no local database
access. Worker conversion paths create only a minimal local session identity for
their SQLite foreign keys and resource links, scoped to server/account/session;
the local identity does not copy the cloud plan, position or heartbeat sequence.
Those conversion paths still require the original worker and local runtime store.
Activity logs, file inventory and generic event dispatch are not moved by this phase.

### Device/session cutover

1. Apply `supabase/migrations/202610170006_playback_sessions.sql` after the catalog
   and source migrations. It is rerunnable and preserves existing cloud records.
2. Finish active playback before cutover. For this test installation, old local
   device/session history is disposable and is not imported or deleted. Browsers
   register their devices again when Novi loads; saved personal playback progress
   already lives in Supabase and is unaffected.
3. Set `NOVI_PLAYBACK_STORE=supabase` and restart Novi, retaining the same server
   identity and signing secrets on each instance. Do not switch back to local
   authority after cloud writes without a deliberate reconciliation.

Hosted validation created a dedicated test device/session without local authority
access, checked account isolation, monotonic heartbeat sequence and backward seek,
rotated token revisions, stopped playback and verified persistent device revocation.
Publishable-key reads of both tables were denied. A fresh process read the stopped
cloud session after cutover; authentication and worker tick endpoints passed, while
the old local device/session row counts stayed unchanged. Repeat mobile-to-desktop
TorBox playback after cutover to validate the interactive path with real clients.

## Phase 3: source records and job queues — active 2026-10-17

`NOVI_SOURCE_STORE=supabase` makes source identities, provider keys, availability,
probe facts and canonical streams authoritative in `novi_media_sources` and
`novi_media_streams`. Cloud catalog mode is required. Registration commits the
catalog first, then source/probe facts atomically, before publishing any local
foreign-key identity or worker asset link. Source reads and playback lookup do
not fall back to old local records during a cloud outage. Signed playback URLs
are resolved when needed rather than copied into source records.

`NOVI_JOB_STORE=supabase` moves task definitions, durable runs/history, video
acquisitions and audiobook acquisitions into server-scoped Supabase tables.
Task enqueue/idempotency, claims, concurrency groups, retry, cancellation,
deadlines and lease recovery use PostgreSQL transactions. Claim tokens fence
stale writes, and heartbeats renew leases during long operations. Acquisitions
also share a server lease across HTTP progress and worker ticks; removal revokes
that lease before parking the record. Jobs continue executing registered local
services. External provider effects cannot share a database transaction; retries
still depend on provider reconciliation and idempotency.

These tables use RLS and service-role-only access. Browser accounts cannot read
them or invoke queue mutation functions. No local queue fallback or duplicate
authoritative queue records are maintained. Minimal local source identities
remain for existing session foreign keys, alongside local worker asset links.

### Source and queue cutover

1. Apply `202610170003_sources.sql`, `202610170004_job_queues.sql` and
   `202610170005_acquisition_queues.sql` from `supabase/migrations/`.
2. Pause source edits and worker ticks. If retaining existing source identities,
   run `node --env-file-if-exists=.env.local scripts/seed-cloud-sources.mjs
   --database PATH` and inspect the counts, then repeat with `--apply`. This
   requires an empty cloud source table and a previously seeded catalog. It
   copies source-linked stream facts atomically, with no assets, files, signed
   URLs, playback sessions or queue history.
3. Set both storage modes to `supabase` in deployment configuration, retaining
   the same Supabase project, server ID and encryption key. Restart the web
   process and verify source reads, worker ticks and browser-role denial.

This installation retained 17 source identities with no existing canonical
stream facts. Queues started fresh; old local test runs were not imported.
Hosted verification confirmed source reads without a local database binding,
durable job completion/history and duplicate suppression, and denied
publishable-key reads on all eight new tables. The running authentication,
acquisition tick and task tick endpoints returned HTTP 200 after restart. Live
cloud jobs appeared while all four old local queue/history counts stayed fixed.

Local backups now identify excluded cloud stores and cover worker-local data
only. Restore is rejected while cloud stores are active, because restoring old
asset/session projections without cloud reconciliation would split their state.
Back up Supabase separately. Switching back to local mode requires deliberate
export/reconciliation after any cloud writes.

## Phase 2: catalog only — active 2026-10-17

`NOVI_CATALOG_STORE=supabase` makes the following Supabase tables authoritative:

- `novi_catalog_items`: movies, series, seasons, episodes, books and chapters.
- `novi_catalog_external_ids`: TheTVDB/Open Library and other provider identities.
- `novi_catalog_metadata`: provider metadata values, selection and provenance.
- `novi_catalog_events`: durable notifications for committed metadata changes.

All tables are scoped by deployment server ID with RLS enabled and access granted
only to the server role. Browser accounts cannot read them directly. Catalog
lookups, new TorBox/audiobook registrations, asset backfill and metadata refresh
all use the selected authority. Cloud failures never read or write local catalog
data as fallback. Ordinary browsing still fetches provider discovery data; these
tables are Novi's registered catalog, not a mirror of every title at TheTVDB.

At the Phase 2 boundary, source records, source probe facts/streams, device/session
state, job queues, generic event dispatch and actual media remained local. Their foreign keys still
require a local `library_items` identity. New cloud registrations therefore write
small local placeholders with the ID/kind and a generic title, never a second
authoritative catalog. Existing local catalog rows are left intact but are no
longer read for catalog lookups. They can be removed with their local consumers
in a later migration. Phase 3 above moves source and queue authority to Supabase.

Catalog hierarchy/external-ID registration is atomic in PostgreSQL. It commits
before local source registration. A local failure may leave a catalog item with
no playable source; retry repairs the source registration. A cloud failure cannot
publish a new local source. This boundary is intentionally not represented as a
distributed transaction.

Metadata replacement atomically updates selected provider values, increments the
catalog revision and records an idempotent catalog event. The existing event task
bridges pending events into the local outbox, then acknowledges them in Supabase.
A bridge outage is retried and does not stop unrelated local events. Metadata
revision and edited movie/series/episode titles survive repeated registrations;
unknown legacy years/durations do not clear known catalog facts.

### Catalog cutover

1. Apply `supabase/migrations/202610170002_catalog.sql` to the configured project.
2. Keep Supabase connection credentials and server identity in deployment
   configuration. They are protected from Setup edits whenever either cloud
   store is enabled.
3. If retaining local sources, seed only their catalog identities and ancestors:

   ```powershell
   node --env-file-if-exists=.env.local scripts/seed-source-catalog.mjs --database PATH
   ```

   Add `--apply` after checking the counts. Pause catalog/source edits during this
   initial seed. It requires an empty cloud catalog and refuses to overwrite an
   existing one. It handles one atomic graph of up to 500 items/1000 provider IDs;
   larger installations need an explicit parent-ordered migration. It copies no
   sources, signed URLs, queues, media files or old metadata values.
4. Set `NOVI_CATALOG_STORE=supabase` and restart the web process. Verify cloud
   lookup, local source references, metadata refresh and browser-role denial.

This installation initialized 21 source-linked catalog items and 13 external IDs.
All 17 existing local source references resolve to cloud items. Live verification
read the cloud repository without a local catalog binding, stored fresh TheTVDB
metadata and a durable event, and confirmed denied publishable-key reads on all
four catalog tables. The live event was acknowledged in Supabase and both
persisted and published by the running local event dispatcher. The running authentication and worker tick endpoints return
HTTP 200 after restart. Old unrelated test catalog records and metadata were not
imported.

Local backup/restore covers only the old local catalog/projection tables; it does
not back up or restore authoritative Supabase records. Switching back to local
mode after cloud writes requires reconciliation, and new local placeholders are
not a catalog backup. Back up Supabase separately.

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

The [2026-10-18 local storage audit](../local-storage/local-storage-audit.md) lists remaining
persisted data, current installation observations, intentional device caches and
old/test-only local copies. It excludes processing and hosting changes.
The subsequent [local cleanup](../local-storage/local-storage-cleanup.md) removed retired test
records, backup contents and development artifacts while preserving all schemas
and worker resource associations.

Legacy asset/file projections and worker runtime associations remain local.
Their later migration can remove identity placeholders when worker foreign keys
no longer depend on local catalog/source/session tables.

### Deferred local-library features — decision 2026-10-18

Keep local-library playback and TorBox streaming on the roadmap as separate
capabilities within Novi, sharing accounts, catalog and personal progress. No
product split or worker-hosting change is part of the storage migration.

Retain `library_files` and `trickplay_sets` unchanged for now. They are draft
schema for incremental filesystem inventory and timeline thumbnail sets,
respectively; neither has active application readers/writers. Current filesystem
indexing uses JSON snapshots. Trickplay has a tested WebVTT helper and a task
declaration, but no connected generation executor or player integration.

These declarations do not commit future local-library work to the existing table
design. Revisit machine-scoped inventory and source selection when implementing
that capability. Neither table requires an immediate Supabase migration.

Account-scoped recent searches and replacement of their legacy local-profile
identity dependency are implemented in Phase 11 above. Device identity, offline
outboxes and explicitly device-private preferences remain local.

Backup metadata is covered by Phase 8 above; direct-play storage dependencies
are addressed in Phase 9. Household discovery aggregates are covered by Phase 10.
Optional legacy inventory, worker runtime projections, process logs and backup
contents still need separate decisions. A final audit of application database
reads and a Supabase backup/recovery workflow remain data follow-ups.

Cloud deployment and its backup/restore operational workflow are separate from
the Supabase storage migration. Worker hosting/execution is not part of Phase 9.

Library files, staging media, worker job files, subtitle caches and converted
segments still use disk. Browser offline caches/outboxes stay on each device.
Supabase persistence does not execute FFprobe/FFmpeg or eliminate the worker.

## Demand-driven maintenance and database growth — 2026-10-18

Migrations 014/015 provide service-only, server-scoped readiness checks. Empty
checks create neither job nor history records. The worker uses single-flight,
wakeable timers rather than repeating short timers: idle acquisition/task sweeps
run every 15 minutes, with immediate best-effort notifications after durable
acquisition inserts, task enqueue, event/catalog/source/metadata changes and
playback creation/heartbeats/transitions. Notifications contain only a queue kind,
use the existing loopback worker token and never include media URLs or user data.
Coalesced hints retain a trailing wake; hints arriving during a pass cannot be
lost. Startup sweeps recover persisted work after restart. The safety sweep covers
missed notifications; it is not a replacement for durable queue state.

Runnable acquisitions retain 15-second polling. Pending acquisitions in retry
backoff keep their timer active even when no record is runnable yet. Events waiting
for retry and queued/running/retry jobs keep task monitoring active. Live playback
sessions or local transcodes retain monitoring after the browser closes, until
sessions expire or work ends. Terminal sessions, dead-letter events and completed
jobs do not keep an idle worker awake. Cloud lease recovery remains in the worker
and atomic claim path; its redundant scheduled job stays skipped. Manual runs,
leases, cancellation, idempotency and failure history are preserved.

Cleanup, backup, metadata and consistency schedules run twice daily. Kept-policy
reconciliation/local asset verification runs at most every 12 hours per process;
saving a policy requests immediate reconciliation and the existing retention API
also enqueues its requested content directly. Playback resource reaping continues
while necessary, but it scans the playback cache only at startup/twice daily.
Prepared-download cleanup is twice daily. Discovery settings refresh every 15
minutes and wake immediately after connection settings change; LAN advertisements
remain available for device discovery. Worker hosting remains a separate project.

With empty queues, the two worker queue endpoints receive roughly 192 scheduled
checks per day combined, plus startup checks, explicit wakes and scheduled work.
Discovery settings add roughly 96 daily reads. Active work produces additional
necessary requests. Routine cleanup/backup runs still have history. Existing
hosted records are not deleted; terminal-record retention is a separate follow-up.

Validation: all 892 tests, production build, TypeScript and scoped lint pass.
Real-worker tests verify idle silence, authenticated queue-specific wakes and
continued acquisitions without a browser; timer tests cover a missed notification,
in-flight wakes, retries and stopping. PostgreSQL tests cover owner-server scoping,
future acquisitions/events, active sessions, pending jobs and browser denial.
Migration 015 is installed with worker-only execution. Live flags showed no pending
work; invalid wake requests returned 401/400 and valid hints returned 202. Six idle
queue requests returned a 900-second interval and created zero job rows. Restarted
the idle media worker without interrupting playback. User playback is a manual
follow-up; existing hosted history remains intact.

## Verification

The next retention phase is governed by
[Data retention and viewing history](../../personal-data/data-retention-and-viewing-history.md).
Review its agreed resume-expiry rules, long-term viewing-data requirements,
proposed operational periods and completion checklist before enabling cleanup.
No new retention policy or historical purge is enabled by that planning document.
R01-R03 are now complete: see the
[audit and approved operational decisions](../retention/retention-audit-and-decisions.md).
Migration 016 protects playback evidence from existing activity cleanup. Ordinary
activity remains at 90 days; approved shorter periods await later tasks and review.

SQL tests execute PostgreSQL permissions, rollback and import behavior in PGlite.
Repository tests cover encrypted runtime hydration, cross-instance refresh,
bootstrap protection, scoped cloud requests, failure behavior and local fallback
mode. These are isolated tests, not proof of a hosted migration or live playback.
