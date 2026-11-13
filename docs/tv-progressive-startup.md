# Progressive TV startup

**Retired 2026-11-13:** the React TV screens and `GET /api/v1/tv/browse` described
here were removed. The shared standalone client loads sections from
`/api/v1/tv/browser` (hosted) and `/api/v1/tv/standalone` (packaged), which reuse
`app/tv/home-data.ts`. This page is kept as history.

The authenticated TV Home, Movies, Shows and Watchlist routes render navigation,
heading and loading placeholders without waiting for personal rows, discovery,
continuation metadata or a backdrop. The general TV loading boundary also retains
navigation instead of replacing the interface with a full-screen loading page.
Search and title details retain their existing data flows behind that boundary.

## Loading contract

- Home/Movies/Shows start independent Continue Watching, Watchlist and discovery
  requests on mount. Watchlist browsing starts just its own page request.
- On a cold start, Home’s hero waits only for discovery and presents up to eight new/popular
  released titles from the existing featured selection rules. Personal row arrivals
  and card focus/hover never change that carousel. Movies/Shows keep their
  focused-title hero. No second player is mounted.
- Home loads artwork for the displayed slide, keeps up to eight account-scoped
  session results for four hours, and aborts obsolete lookups. Movies/Shows request one initial backdrop.
  Row focus/hover never requests artwork or acquires media. Poster fallbacks remain
  usable while the optional landscape image loads.
- Each section has its own failure/retry state and a 20-second client timeout.
  Retry affects only that section; duplicate retries coalesce. There is no timer
  refreshing content while idle. Leaving the route aborts outstanding requests;
  late/obsolete responses cannot overwrite a retry or the next page.
- Closing playback synchronizes shared history, then revalidates mounted browse
  sections or refreshes the title’s server data without replacing the document.
  A restored Home browser Back cache also revalidates in place; other restored TV
  pages retain the reload fallback.

Home now keeps a bounded, four-hour presentation snapshot in session storage.
It is scoped to the authenticated owner, with independent section expiry. Stored
rows exclude playback contexts/targets and use plain title-detail links. Authentication
rejections clear saved Home/artwork data. Disabled/corrupt storage falls back to a
cold load. Personal HTTP responses remain private/no-store; no shared Worker cache
or persistent offline Home is introduced. Every mount/return starts fresh section
requests while retaining usable cached rows, with explicit retry on refresh failure.
Continue Watching still reads the authenticated viewer's progress/dismissals and uses the existing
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
page, up to eight Home features (one artwork lookup per displayed slide, no
  prefetch), one initial Movies/Shows backdrop and up to 20 continuation groups
  before display bounds.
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


## Home carousel and detail presentation

The featured Home hero rotates every 20 seconds only while fully in view, with
no focus or pointer inside, no open player/dialog, a visible document and no
reduced-motion preference. Manual previous/next pauses rotation; the pause control
can resume it. These timers only change slides, never refresh catalog/personal
rows. One feature ID is saved per account in session storage so Back can restore
the slide. Only bounded presentation metadata is cached, never playable targets.

Home and title details share the cinematic hero styles: wide landscape artwork,
a dark text scrim, readable metadata, and rounded actions. Title details retain
the real Play/Resume, Start over, Watchlist and watched-state actions. Descriptions remain clamped in the hero with an ellipsis; there is no separate
full-synopsis dropdown. Watchlist and watched actions sit immediately beside the
primary playback action in one remote-navigation row, followed by Start over.
Home’s Play and More info are the main vertical navigation targets; secondary
previous/next/rotation controls are reachable with Right from More info. More info
opens title details. Play immediately primes the retained media element during the
button gesture, then resolves fresh metadata/progress via authenticated
`POST /api/v1/tv/play-target`. This read-only endpoint validates the expected owner
and reuses title-details episode ordering, release/local availability and resume
selection. Only then does the existing launcher acquire a source. Target resolution
has a 20-second timeout; leaving/cancelling aborts it. No playback is acquired while
browsing, caching or rotating slides.

The TV shell, cards and More info use client links with prefetch disabled to avoid
speculative private/provider reads. Title playback closure refreshes server data
in place. A synchronous TV background reduces blank first paints. Cold starts and
full reloads can still briefly show a shell while assets/authentication load; this
is not a guarantee of zero blank frames on every webOS version.

Focused content keeps roughly 18% of the viewport free below it (120–190 pixels
in the remote helper), plus trailing page padding. This applies to rails, grids,
episode controls and other TV content, excluding dialogs/player controls. Primary
buttons remain reachable without routing vertical navigation through secondary
carousel controls. Saved focus also restores on client navigation.

Sample browser checks at 1280×720 and 1920×1080 cover remote controls, row/feature
independence, slide restoration, progressive arrivals and detail action layout.
Physical LG acceptance remains a manual check.


Follow-up sample checks confirm cached Home content appears before delayed fresh
responses with no hero loading message, cached artwork avoids another lookup,
Play acquires only after explicit activation, vertical navigation skips carousel
utilities, and the final episode’s selected control retains about 130 pixels of
bottom space at 1280×720. At 1920×1080 the safe area is about 190 pixels. These are
sample browser results; verify perceived launch speed and real playback on the LG.
