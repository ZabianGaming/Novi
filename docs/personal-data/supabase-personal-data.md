# Supabase personal data

Video playback progress, watchlists, and playlists use the existing Supabase
project and signed-in account. This starts fresh cloud tables; it does not import
old SQLite/D1 records. Audiobook listening progress, bookmarks and followed
authors now use the same project through the second migration.

## Apply once

1. Open the existing project's Supabase SQL Editor as a project administrator.
2. Run the entire `supabase/migrations/202610130001_personal_data.sql` file.
   It is transactional and safe to rerun against the schema it creates. It does
   not repair an unrelated, incompatible schema with the same table names.
3. Keep the app's Supabase URL and publishable key pointed at that same project.
   Normal personal-data requests use the signed-in user's cookie JWT with the
   publishable key. A service-role key must not be used for these queries.

Applied successfully in the configured Novi project through the Supabase SQL
Editor on 2026-10-13. Live GET probes confirm all four tables are reachable; both
RPCs exist and reject requests without a user identity. A read-only catalog query
confirmed RLS enabled and forced, one owner policy on each table, authenticated
access and no anonymous read permission. Live signed-in, two-device acceptance
is still required.

## Storage contract

### Public playlist setup

Run `supabase/migrations/202610160001_public_playlists.sql` after the base
personal-data migration. Applied successfully to the configured project on
2026-10-16. It adds default-private `novi_playlists.is_public`, an authenticated
public reader and an atomic import RPC. No existing playlist becomes public.

`novi_public_playlists(p_id text default null)` returns up to 200 public playlist
summaries; an ID also returns that playlist's allowlisted title metadata. This
reader uses definer permissions to cross the unchanged owner RLS boundary, checks
`auth.uid()` and omits account IDs. Anonymous execute is revoked. Ordinary table
queries remain owner-only, even for published playlists.

`novi_import_playlist(p_items jsonb, p_target_id text default null, p_name text
default null)` runs with invoker permissions. It creates a private playlist or
locks the signed-in user's destination, inserts at most 500 validated references,
skips duplicates and updates the destination in one transaction. Unreadable
destinations return null. The Novi API resolves a readable public/personal source
before calling this RPC; it never trusts client-supplied owner IDs or source
metadata. Copy records contain no live source relationship.

The new schema suite exercises reruns, public/private reads, anonymous denial,
unknown-field stripping, owner isolation, duplicate merging, rollback and snapshot
independence in PostgreSQL. Config Backups still exclude hosted playlists.

| Table | Primary key | JSON record |
| --- | --- | --- |
| `novi_playback_progress` | `user_id, progress_key` | Camel-case `ProgressRecord`, including `watchedAt` |
| `novi_watchlist` | `user_id, media_type, media_id` | Camel-case `WatchlistItem`, including `addedAt` |
| `novi_playlists` | `id` | Separate `name`, `created_at`, `updated_at` columns |
| `novi_playlist_items` | `playlist_id, media_type, media_id` | Camel-case `PlaylistItem`, including `addedAt` |

All tables have a UUID `user_id` referencing `auth.users`. Playlist IDs are
`playlist_<uuid>`. Items also have a composite foreign key on
`playlist_id, user_id`, so an owned item cannot reference another account's
playlist. Account or playlist deletion cascades to its dependent records.

Every table enables and forces row-level security. The authenticated role can
only select, insert, update, and delete rows with `user_id = auth.uid()`.
Anonymous access is revoked. Both RPCs use invoker permissions and derive the
owner from `auth.uid()`; neither elevates privileges. Project administrators and
service roles retain their normal administrative access.

### RPCs

- `novi_save_progress(items jsonb, removed_keys text[]) → void`: one atomic
  batch, at most 500 combined entries. Items must be an array of valid progress
  records. Pass an empty array for either unused collection. Updates replace
  records only when the incoming `watchedAt` is at least as recent as the stored
  timestamp. Deletes run after upserts, matching the existing bulk API. A bad
  entry rolls back the entire batch. Duplicate keys are handled in input order.
- `novi_set_playlist_item(p_playlist_id text, p_item jsonb,
  p_remove boolean default false) → boolean`: returns `false` for an absent or
  inaccessible parent; callers map that result to 404. Adds accept validated
  playlist metadata and optional `addedAt`; missing timestamps are generated in
  UTC. Removes require only `mediaType` and `mediaId`. Item changes and the parent
  `updated_at` change occur atomically. The parent row is locked to serialize
  concurrent changes. Removing an already absent item still returns `true` when
  the playlist exists.

Watchlist writes use an ordinary owner-scoped upsert. Database triggers preserve
both the original `added_at` and JSON `addedAt` on watchlist/playlist-item updates.
The schema checks JSON identity against indexed columns and validates record
types, important field limits, and finite timestamps. Records are limited to
64 KiB as a defensive storage bound. Routes remain responsible for normalization
and full URL parsing; SQL checks are a second boundary.

## Verify after setup

Local schema regression checks run with
`node --test tests/supabase-personal-data-schema.test.mjs`. They execute the
migration twice in an in-memory PostgreSQL runtime (PGlite), using stub Supabase
auth roles and two account IDs to exercise actual RLS, atomic rollback, timestamp
conflicts, ownership constraints, anonymous denial, and cascading deletion.
They do not contact the hosted project or replace the deployed checks below.

- In account A, save video progress, a watchlist item, and a playlist. Reload and
  sign into account A on a second device; confirm each record appears.
- In account B, confirm A's rows are absent. With B's authenticated JWT, direct
  REST reads filtered to A must return no rows, and attempts to create/update
  rows owned by A must fail. Attempting to bind B's item to A's playlist must
  also fail. Repeat without a JWT to verify anonymous reads/writes are denied.
- Save a newer video timestamp, then replay an older valid batch; the newer
  progress must remain. Include one invalid record in a batch and confirm no
  other entries from that batch were committed.
- Update a watchlist item and an existing playlist item; confirm their original
  `addedAt` values remain and the playlist's `updatedAt` advances.
- While offline, record progress and reconnect. Confirm pending entries upload
  using their original `watchedAt`, clear only after a successful response, and
  remain associated with the account that recorded them. Test a sign-out/account
  switch before reconnecting; pending progress must not transfer to another
  account. Temporary cloud failures must retain pending progress for retry.

The SQL file alone cannot verify browser offline queues, environment credentials,
or deployed authentication. Run these checks against the deployed app after
applying the schema.

## Fresh start and availability

Production requests use Supabase only. Missing tables or a cloud outage return
an explicit unavailable response; Novi does not fall back to the old local
personal-data tables. The explicit automated-test flag retains the local stores
for isolated regression tests; do not enable it on a family server.

The browser history/profile/offline outbox uses a fresh v2 namespace. Existing
v1 test caches are not imported or uploaded. Normal playback and Files playback
queue progress under the authenticated account ID and retry after reconnecting.
Cloud history plus pending writes populates Continue Watching, so stale cached
history does not recreate deleted cloud records. Manual unwatch actions require
a working connection; they are not durable offline deletion requests. Watchlist
and playlist edits require a connection too.

Changing hosts while keeping this Supabase project keeps cloud personal data.
Local server backups do not back up these tables. Arrange a separate Supabase
backup/export and restore drill. Provider credentials, library data, audio/video
files, jobs and downloads remain on the server.

## Audiobook personal data

Apply `supabase/migrations/202610130002_audiobook_personal_data.sql` after the
video migration. Applied to the configured project on 2026-10-13; live table/RPC
probes and SQL catalog checks confirm the three tables, enabled/forced RLS,
owner policies, and no anonymous reads. No local test records are imported.

- `novi_audiobook_progress`: one JSON progress record per user/book; includes
  chapter index, positions, total duration, speed, completion and original updatedAt.
- `novi_audiobook_follows`: author identity/name and follow date per user.
- `novi_audiobook_bookmarks`: chapter/position and optional note per user/book.
- `novi_save_listening_progress(p_record jsonb)`: invoker RPC derives auth.uid();
  older device timestamps cannot overwrite newer cloud progress.

Audio asset IDs and paths stay local. Cloud progress omits assetId and resumes
using the book's chapter index/position. The player pins saves to its signed-in
owner, writes immutable device outbox entries before sending, and retries on
reconnection/app use. Pending records are acknowledged individually only after
success; an account switch cannot transfer them. Bookmarks and author-follow
edits still require an online connection. Full offline audio-file playback is not
introduced by this change. Test actual listening/resume across two devices.

Include these tables in the separate Supabase backup/export plan. Moving data
into Supabase does not configure scheduled off-site backups automatically.
