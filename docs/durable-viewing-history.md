# Durable viewing history (R11-R13)

Delivered: 2026-10-18. These tasks add account-owned history independently of
resume positions. [R14-R17 measured watch time](measured-watch-time.md) now adds
collection/totals; resume expiry remains R18-R21. No technical-data hold or cleanup
control is released.

## Storage and access

Migration 022 adds `novi_viewing_history`, keyed by account and viewing UUID.
Each compact row stores movie/episode/book identity, bounded display metadata,
first/last observed dates, completion and origin (`playback` or `manual`). It has
no position, runtime, playback URL, media file handle or technical-session FK.
Metadata accepts only name/year/episode/author fields. Watch time is explicitly
unknown in the R11-R13 baseline; R14-R17 stores measured intervals separately.
History reads now use `watchTimeStatus: not_loaded`; use the watch-time API for
measured totals and explicit unmeasured-history status, not an invented zero total.

RLS is enabled and forced. Authenticated users can select only their own rows;
anonymous/service roles cannot read or invoke the personal history RPCs. Direct
browser inserts/updates/deletes are denied. The mutation RPC runs with definer
privileges but derives ownership exclusively from `auth.uid()` and validates
the entire bounded batch. It never accepts an account ID from the payload.
Account deletion still cascades its history. Operational retention cannot delete
these rows through the R10 executor or a progress/session cascade.

Migration 023 adds `novi_record_viewings` and `novi_viewing_history_page`.
Same-account/viewing updates serialize with advisory locks acquired in sorted
UUID order. Conflicting media/origin reuse is rejected. Duplicate/out-of-order
reports merge first/last dates monotonically and preserve completion. No heartbeat
row is appended on each save. Different viewing UUIDs preserve repeat viewings.
Dates must be finite/ordered, with a five-minute future-clock tolerance; legitimate
older offline observations retain their own dates rather than the upload date.

## Recording paths and grouping

The shared public client core powers the web video player, audiobook player and
matched static offline player. It was added to the version-5 public offline shell;
R14-R17 advances that shell to version 6 with measured-time support. Authenticated
API responses are never added to that cache.

- A read-only initialization lookup may find the most recent incomplete playback
  for the account/title. Resuming that known viewing keeps its ID across devices
  or technical-session/source replacements. A completed viewing, explicit
  start-over or replay after ending gets a new ID.
- Actual native `playing` starts observation. Preload, opening a page, title
  matching, failed startup and paused seeks do not create a playback row. Playing
  time updates record at most once per ten seconds; pause/visibility/close flush
  the last observed frame date rather than renewing it with idle time. This is
  observation dating, not measured watch time.
- Native completion and the existing near-end convention update completion.
  Seeking/skipping never creates a watch-time contribution. Audiobook chapter
  changes retain the book viewing ID; only the final chapter ends that viewing.
- Lookup failures or starts before a remote continuation is known use the best
  known local identity or a fresh UUID. Once observation has selected an ID, a
  late response cannot rewrite it. Independent/offline starts are not guessed to
  be the same viewing from coincident timestamps; ambiguous starts may remain
  separate records. R16's actual-time accounting now unions their overlaps.
- Marking watched creates an explicit manual action, with one instant and no
  measured watch time. Unwatch/removal changes current progress, not past playback
  or manual-action history. These origins must remain distinguishable in metrics.
- Unmatched local files and external players without playback reports do not
  claim account viewing history. Matching a file does not import its old local
  resume snapshot as a viewing.

## Offline delivery and account changes

History has its own account/viewing outbox, separate from the latest-per-title
progress queue. A summary contains no resume position. Queue compaction never
combines different viewings, and acknowledgments remove only the exact serialized
entry that was sent; a newer save made in flight survives. First/last dates and
completion merge without regression. A late older completed upload cannot erase
a newer active-viewing pointer.

Flushes occur after actual activity or during existing reconnect synchronization,
in batches of ten to stay within browser keepalive limits. No new idle polling
loop is added. Failed requests stay queued; an account mismatch cannot acknowledge
or transfer another account's history. Offline history delivery happens even
when newer desktop progress supersedes an older queued resume position. Storage
failures do not interrupt media playback, but a device unable to retain its outbox
cannot guarantee recovery of observations that never reached the server.

## History API and pagination

`GET /api/v1/viewing-history` accepts `expectedUserId`, `limit` (1-100), optional
opaque `cursor`, and optional exact media `key` for continuation lookup.
It returns the authenticated `userId`, history items, and `nextCursor`.
`POST` accepts that expected account plus at most 100 validated observations.
Both routes use the signed-in JWT through the existing personal-data client and
return `Cache-Control: private, no-store`. No admin key or SQLite fallback is used.

History uses keyset pagination by `(last_observed_at DESC, viewing_id DESC)`.
Cursors retain PostgreSQL timestamp precision, including fractions beyond JS
milliseconds. Reads fetch one extra row to determine the next page. New inserts
do not shift offsets and hide older pages. Updates to an existing active viewing
can move it toward the top of this live list; Refresh loads the latest ordering.

The existing Watch History page now uses this ledger and a Load older history
control, with loading/retry/account-change states and deduplication on append.
It no longer reads the bounded 500-item browser resume snapshot as history.
Account changes remount the page's state and abort outstanding reads. Dates show
the agreed initial America/New_York zone, including its abbreviation; saved-zone
preferences and dated watch-time metrics are now available through the R17 API;
connecting their interface remains follow-up work.

Continue Watching, title actions and existing resume/offline progress APIs keep
their existing behavior and caches. Their bounded snapshots are not a cap on
durable history. No old snapshots are imported: the earlier model cannot prove
repeat viewings or actual elapsed time. Existing positions remain stored, but the
new history timeline begins with observed playback/manual actions after delivery.

## Verification and remaining gates

- 36 focused tests pass, including real PostgreSQL RLS/permissions, account
  deletion, atomic invalid batches, retries/conflicting identities, partial/repeat
  records, late offline dates, 650-row pagination with timestamp ties/new inserts,
  resume-removal independence, collector events, chapter boundaries and in-flight
  acknowledgments. Compiled API tests verify the authenticated JWT, not a service
  key or local database.
- TypeScript and scoped lint pass (the existing audiobook image warning is
  unchanged). The production build passes. The full suite passed 936 tests;
  after the final already-playing offline-match and pending-status refinements,
  all 36 focused regressions, TypeScript and scoped lint passed again.
- The actual history component was tested against an isolated synthetic API:
  loading older history appended 50 records to 76; refresh returned to page one.
  Desktop and 390px mobile layout, long names and dates were visually checked.
  The fixture used a stub header; no private user data or production fixtures
  were created for browser verification.
- Migrations 022/023 are installed in Supabase; forced RLS, restricted writes and
  function permissions were inspected. No historical import, cleanup invocation,
  resume expiry or watch-time preservation rollout was enabled.

The owner confirmed production playback across mobile/desktop after this delivery.
R14-R17 adds measured contributions/totals with a separate live measurement gate;
that gate and R22 release review remain before technical evidence can be deleted.
