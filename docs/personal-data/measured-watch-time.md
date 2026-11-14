# Measured watch time (R14-R17)

Delivered 2026-10-18. Deployment/validation evidence is recorded in the task
ledger. The owner's successful cross-device playback check completed the R12
manual gate before this phase. This phase does not release any cleanup hold,
enable resume expiry, or add the R25 statistics interface.

## What is measured

The shared native-media collector serves web video, audiobooks and matched offline
playback through the existing history tracker. `playing` establishes an anchor;
subsequent advancing `timeupdate` samples confirm actual playback. Elapsed time
comes from `performance.now()`, independent of playback rate and resume offset.
Positions are used only transiently to reject jumps; they are never stored in
watch-time contributions.

Pause, waiting, stall, seek, ended, emptied, error and page close seal only the
last confirmed samples. A rate change seals the old segment and starts a new
anchor. Seeking backward permits new elapsed watching afterward. Chapter changes
preserve the viewing ID; a replay after completion gets a new viewing and stream.
Opening/preloading/matching a paused file or marking watched adds no measured time.

Samples must arrive within 2.5 seconds, show positive plausible movement at the
current playback rate, and have consistent wall/monotonic clocks (within 250ms).
The movement tolerance is 150ms of media time or 20% of expected advancement,
whichever is larger. Gaps, clock jumps and unexplained position changes are
discarded, not extrapolated. Segments seal around 10 seconds and never exceed
15 seconds. No idle interval/heartbeat loop was introduced.

This is deliberately conservative: the unconfirmed tail before a stop/crash and
long browser-suspended intervals may be unmeasured. A terminal event cannot prove
those missing seconds were watched. Buffering/seek time cannot be recovered from
the media offset. Native events are client observations, not tamper-proof proof
of a person's attention; the server bounds and validates them, not the media itself.

## Reliable delivery and compact storage

Each player tracker assigns a recording stream UUID and ascending segment
sequence. Sealed outbox entries have immutable UTC endpoints and include a compact
viewing snapshot. An exact retry is therefore the same interval. Entries remain
account-owned in a separate device outbox until acknowledged; only the exact
serialized sent entry is removed. New writes made in flight survive. Failed or
account-mismatched requests retain the original data. Existing reconnect sync
delivers history/time independently of newer resume-position snapshots.

Migration 024 installs `novi_watch_coverage`, keyed by account, stream and UTC day,
linked only to durable viewing history. UTC-midnight crossings split into two
day rows. PostgreSQL multiranges union coverage in place: ordinary contiguous
samples become one range rather than permanent heartbeat rows. `max_sequence`
is a monotonic high-water mark, **not** an acknowledgment cutoff: older sequences
can still add legitimate missing coverage. A stream cannot change viewing identity.

The authoritative idempotency operation is interval union, not adding a submitted
number of seconds. Repeated/overlapping ranges count once even across different
stream IDs. Stream/sequence identity is retained in transport; individual sequence
receipts are not stored forever. This does not authenticate a deliberately modified
client report as the same retry; clients must retain the immutable endpoints.

Each request permits 100 contributions / 512KiB; browser delivery uses batches of
10 under keepalive limits. Contributions are positive, at most 15 seconds, within
their playback-origin viewing dates and no more than five minutes in the future.
There is no age cutoff on legitimate delayed offline reports. Each compact daily
coverage value is capped at 128KiB: unusually fragmented reports that exceed that
bound fail atomically and stay queued; existing coverage is never trimmed.
Continuous playback normally adds one compact row per player stream/day, not
one row per ten-second report. Pauses/seeks add ranges within that row.

`novi_record_watch_time` validates and records history and coverage in one
transaction, serializes matching streams, unions duplicate/out-of-order intervals
and rolls back a mixed invalid batch. The account comes exclusively from
`auth.uid()`. Forced RLS permits owner-only reads; direct mutation, anonymous and
service-role RPC access are denied. No URLs, media position, technical session,
event, job or source FK is retained. Account deletion cascades via durable history;
resume/session cleanup cannot remove totals.

## Totals, dates and preferences

`GET /api/v1/watch-time?expectedUserId=…&from=YYYY-MM-DD&to=YYYY-MM-DD`
returns:

- `accountSeconds`: lifetime union across all account streams/titles.
- `selectedSeconds`: lifetime union for the optional exact `key` and/or
  `viewingId` filter; without filters it equals the account total.
- `days`: selected union split at each local midnight in the inclusive requested
  range (at most 366 dates), including zero days.
- `timeZone`: saved IANA zone, initially America/New_York.
- `unmeasuredPlaybackViewings` and `measurementStatus: observed_only`: older
  playback without contributions is unknown, not fabricated runtime or zero
  watching. Even a measured viewing may have unobserved gaps.

Different simultaneous titles each retain their legitimate title attribution;
their title totals can exceed the account total when summed. Overlapping reports
of the same title count once in its title total. Date bucketing unions first,
then intersects local day boundaries, including 23/25-hour daylight-saving days.
Day sums equal the selected coverage **within the requested dates**, not lifetime
coverage outside that window. Changing zones regroups instants without changing
lifetime totals.

`POST /api/v1/watch-time` accepts `{expectedUserId,items}` and records sealed
segments. `PUT` accepts `{expectedUserId,timeZone}` to save the validated IANA
zone in `novi_viewing_preferences` using `novi_save_viewing_time_zone`. R25 now
provides [Watch Statistics](watch-statistics.md) for lifetime/date totals and that
preference. Watch History also reads the saved zone on page load, with an explicit
UTC fallback when the preference cannot be read.

All API paths require authentication, pin the expected account and use its JWT,
return private/no-store responses and have no SQLite/admin-key fallback. Queries
are on demand; no daily aggregate-writing jobs or idle polls were introduced.

## Validation and release limits

PostgreSQL tests cover migration replay, permissions, atomic rejection, compact
merging, repeated/out-of-order uploads, independent devices, same/different-title
overlaps, original offline dates, midnight, both DST changes, preference regrouping,
unknown history, resume independence and account deletion. Fake-clock native-event
tests cover excluded states, speed changes, rewatching, large gaps, clock changes,
shutdown and account/outbox races. Compiled production API tests verify cookie/JWT
ownership, validation and restricted Supabase RPC calls.

Migration 024 is installed in Supabase. Hosted checks verified forced RLS,
restricted writes, union of overlapping ranges and disabled retention controls.
The full suite passed 950 tests; final first-frame/stall timing refinements passed
a fresh production build, all 51 focused regressions, TypeScript and scoped lint.
No synthetic playback rows were inserted into production for these checks.
After delivery,
the owner should play a short known interval, pause/buffer/seek, continue on another
device and confirm measured totals grow only during confirmed playback. The
statistics interface is now delivered in [R25](watch-statistics.md); R24 recorded
the owner's successful playback and follow-up preservation review.
All operational cleanup controls and the playback-data hold remain unchanged.
