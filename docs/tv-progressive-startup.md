# Progressive TV startup

The authenticated TV Home, Movies, Shows and Watchlist routes render navigation,
heading and loading placeholders without waiting for personal rows, discovery,
continuation metadata or a backdrop. The general TV loading boundary also retains
navigation instead of replacing the interface with a full-screen loading page.
Search and title details retain their existing data flows behind that boundary.

## Loading contract

- Home/Movies/Shows start independent Continue Watching, Watchlist and discovery
  requests on mount. Watchlist browsing starts just its own page request.
- The first completed title can populate the hero. Discovery or continuation may
  arrive later without replacing a focused/hovered selection or mounting a second
  player. Poster fallbacks appear before the optional backdrop finishes.
- One optional backdrop is requested for the first available Home/Movies/Shows
  title. Focus/hover movement never requests another backdrop or acquires media.
- Each section has its own failure/retry state and a 20-second client timeout.
  Retry affects only that section; duplicate retries coalesce. There is no timer
  refreshing content while idle. Leaving the route aborts outstanding requests;
  late/obsolete responses cannot overwrite a retry or the next page.
- Closing playback still uses the shared history synchronization and page reload
  so continuation is recomputed from current server progress.

No personal-title or playback snapshot is persisted for fast startup. Continue
Watching reads the authenticated viewer's progress/dismissals and uses the existing
continuation resolver, episode/release/local-library rules and playback launcher.
Synopsis comes from metadata already fetched by that resolver, adding no request.

## Ownership and request boundaries

`GET /api/v1/tv/browse` requires normal Novi authentication. The server derives the
owner from the verified session, validates section/view/title parameters, and
returns `private, no-store` responses. `expectedUserId` can reject a changed
account; it cannot select another account. Client code also checks response owner
before applying data. Authentication/account changes stop all outstanding work
and return through sign-in/reload. Raw backend failure details are not returned.

Page/rail bounds remain unchanged: 12 cards per Home rail, 30 Watchlist cards per
page, one initial backdrop and up to 20 continuation groups before display bounds.
No schema, credentials, enrollment or media-session changes are required.

## Interaction while loading

Focus is restored only after its saved card is available, or after all sections
finish so a missing-item fallback is meaningful. Early arrows/pointer input still
take priority over automatic entry focus. Later section arrivals preserve the
active visual anchor, including when an empty preceding row disappears. An
explicit retry can focus the newly loaded row, keeping the entire card on screen.
Updates behind an open player/dialog never take its focus.

## Verification

Controlled browser fixtures at 1280×720 and 1920×1080 deliberately delay Watchlist,
discovery, continuation and artwork independently. In one local run the shell DOM
was present at 52 ms, first data at 1,866 ms, while continuation was held for nine
seconds. These illustrate ordering in a sample environment, not physical-TV or
production launch-time measurements.

The browser walkthrough verifies early navigation/content, stable hero selection,
one initial backdrop, no focus-triggered reloads, a late empty-row collapse with
unchanged focused card/visual position, and retrying only the failed section.
Tests cover aborted/late responses, timeout/retry, malformed data, account changes,
caller-scoped server reads, bounded grids and continuation targets.

Compiled workerd smoke checks request authenticated Home/Movies/Watchlist while
their egress interceptor rejects catalog/personal-data/media reads: SSR still
returns navigation and loading content. Unauthenticated section reads return 401;
an expected-account mismatch returns 409 with private/no-store headers.

Hosted changes load through the existing IPK. Authentication, the launcher's
reachability check, initial asset downloads and TV rendering still affect total
launch time; this change removes content aggregation from the initial browse-page
response rather than claiming those costs disappear.
