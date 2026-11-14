# Watch statistics — R25

Delivered October 19, 2026, after completing R24's current-release checks.
Open **Account → Watch Statistics** (`/account/statistics`), or use the link on
Watch History. The page requires sign-in and reads the existing protected
`/api/v1/watch-time` API using the current account's expected ID and JWT.

## Display and preferences

- Lifetime watch time uses the existing account-wide union of actual confirmed
  playback intervals. Simultaneous devices/titles count overlapping time once.
  Pauses, buffering, seeks, skipped content and playback speed do not manufacture
  extra watching time. This interface changes no collection/accounting rules.
- Selected-date watch time sums the existing date-bucketed account union. Initial
  dates are the last 30 calendar dates in the saved zone; custom ranges allow up
  to 366 inclusive dates. The local current date is derived from the saved zone,
  independently of the browser's local zone and daylight-saving day length.
- The timeline lists dates with measured playback, newest first, with exact
  durations and a small visual comparison. Zero days are omitted; no measured
  coverage gives an explicit empty state. Missing contributions in old playback
  history are disclosed and never replaced with runtime or resume offsets.
- Statistics time zone accepts a valid IANA zone or UTC, offers common
  suggestions and uses the existing PUT preference API. Save/discard and unsaved
  state are explicit. Saving preserves finite/Never resume settings, and changing
  resume settings preserves the zone. No real account preference was changed in
  validation; preference writes were tested with isolated fixtures/PostgreSQL.
- Watch History reads that saved zone on page load through the existing API.
  Dates use its time zone, or clearly labeled UTC when the preference read is
  unavailable. Failure to load that preference does not hide viewing history.

Queries run on page load or explicit date/save/retry actions. There is no refresh
timer, polling loop, new collection/aggregate job, schema or stored metrics copy.
The statistics view initially requests a UTC range to discover the saved zone;
it makes one corrected request only if the zone's current calendar date differs.
Watch History makes one preference/totals read per load, independent of paging.
Saving a zone refreshes the currently displayed date range without changing
lifetime coverage or discarding an independently edited date draft.

## Failure and account boundaries

Account-keyed components abort pending requests on unmount/account change. Reads
validate ownership, measurement contract, nonnegative finite totals and complete
date rows before displaying a response. Wrong-owner responses cannot populate
totals. Request failures expose an explicit Retry action with no automatic
retry loop; existing successfully loaded totals keep their original date/zone
labels while a new request is unavailable.

Failed preference saves retain the draft. A successful save followed by failed
timeline refresh separately reports both outcomes and permits explicit retry.
Date refreshes preserve an unsaved zone draft; zone refreshes preserve independent
date inputs. No client service-role key or local-database fallback was introduced.

## Validation

- Full suite: 966 tests pass. Final build, TypeScript and scoped ESLint pass.
  The final history-zone refinement also passes 32 focused date, history,
  watch-time and resume regressions before the final full-suite rerun.
- Tests cover UTC/local-midnight differences, DST calendar arithmetic, leap days,
  366-date bounds, 25-hour days, malformed dates/numbers, account mismatch and
  non-estimation of unknown playback. PostgreSQL verifies zone/resume preferences
  remain independent.
- Browser verification renders the actual components with synthetic fixture APIs:
  desktop and narrow mobile layout, no horizontal overflow, date application,
  time-zone save/discard, draft preservation, initial GET error/retry, empty
  coverage, rejected wrong owner, failed PUT, successful PUT with failed refresh,
  and account switching while a prior response is delayed. The late response
  cannot replace the new account's totals. History's saved UTC zone and explicit
  fallback are checked separately.
- Private screenshots and interaction results live in `.novi/r25/`; they contain
  **synthetic statistics**, not the owner's measured totals. Temporary fixture
  files/caches are ignored and do not become application data stores.

R24 confirmed real owner playback, one healthy scheduled maintenance pass and
overnight preservation/growth. There remain no eligible production deletion
candidates or finite account preferences; do not claim an observed nonempty
production purge. Refresh recovery/impact evidence before that future operation.
R25 changes no retention controls, thresholds, playback transport or media worker.
