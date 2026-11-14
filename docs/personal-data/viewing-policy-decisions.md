# R04: viewing policy decisions

Recorded: 2026-10-18. Status: R04 complete; R11-R21 history/watch-time/resume implementation delivered; expiry rollout remains disabled.
This records requirements; it does not add preferences, collect watch time or
enable resume expiry. See the [implementation plan](../archive/retention/retention-implementation-plan.md).

## Resume lifetime

The owner selected **keep permanently by default, with the option to change it**.
The account default is therefore Never. Offer finite inactivity durations of
2 weeks, 6 weeks, 3 months, 6 months, 12 months and custom days alongside Never.
For implementation, represent those finite choices as 14, 42, 90, 180 and 365
days; label them in days where needed to avoid implying calendar-month arithmetic.
Validate custom days as a positive whole number with an explicit supported range
in R18; reject invalid values rather than silently converting them to Never.
R18 selected a supported custom range of 1–3650 whole days. Implementation and
disabled-rollout details are in [Resume preferences and expiry](resume-expiry.md).

A finite preference measures inactivity from actual viewing of that title.
Metadata access, synchronization and pauses do not renew it. Expiry deletes the
resume position and removes the Continue Watching entry, retaining viewing
history, completion state and measured watch time. Opening an unfinished title
after expiry starts at the beginning. Never must be explicit, not an accidental
fallback for missing/invalid data.

Protect active playback and concurrent updates at expiry. Offline reports and
device caches must not resurrect expired positions; they may still contribute
legitimate dated viewing and measured watch time. R20/R21 must define versioning
and stale-report handling without keeping an indefinite copy of deleted positions.

## Measurement and dates

The owner selected **Use these time rules**:

- Store viewing timestamps in UTC. Display and group by the user's saved IANA
  time zone, initially America/New_York. Zone changes regroup stored instants;
  they must not change elapsed totals. Account for daylight-saving boundaries.
- Count real elapsed playing time. One real minute at 2x speed adds one minute;
  media-position changes are not the measurement clock.
- Exclude buffering, pausing, seeking and stopped time. Rewatches count again.
  Resume offsets, skipped sections and manually marking watched add no measured
  time. Preserve partial and repeated viewings with their dates.
- Deduplicate retransmissions, retries and handoffs. Bound unobserved gaps and
  validate out-of-order/offline reports in R15/R16. Retain their actual viewing
  dates rather than attributing all delayed uploads to the upload date.
- Older watch time without reliable measurements remains unknown. Do not infer
  it from runtime, progress, completion flags or session start/end duration.

Exact heartbeat cadence, gap bounds, interval validation and transport identities
belong to the collector/ingestion tasks. They must demonstrate these rules before
technical playback evidence can be deleted.

## Concurrent playback

The owner selected **Count overlaps once**. Account watch time is the union of
validated playing intervals across devices/sessions, not their sum. Duplicate
reports and handoffs are always deduplicated. Overlapping reports of the same
title also count once toward that title's total.

Preserve each title's legitimate viewing attribution without arbitrarily assigning
simultaneous viewing to one title. For different simultaneous titles, each title
can retain its own watched interval, while the account total counts the overlap
once. Consequently, summing title totals may exceed the account total; these are
different aggregations, not an accounting error. Date-based account metrics must
use the same interval union before splitting at local date boundaries. R14-R17
must test overlaps, handoffs, repeat viewings and these aggregation semantics.
