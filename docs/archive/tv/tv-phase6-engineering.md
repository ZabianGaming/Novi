# TV UI Phase 6: engineering acceptance

Date: 2026-11-01. Branch: `codex/lg-webos-app`. Baseline: `ffb6ed2`.
Candidate deployment/validation is recorded by the normal preview release receipt.

## Player revision

The player returns to a compact overlay: title/Back plus supported version/fallback
actions at the top, a thin timeline and one bottom icon row. Play/Pause, 10-second
transport, elapsed/runtime, Audio and Captions stay directly reachable. Settings
contains Quality and Info. Icons expose accessible names and visible focus/hover
labels. Menus restore their opener; nested Back returns to Settings first.
The single shared video, session, recovery and progress implementation is retained.
TV version replacement keeps the focused button enabled while its existing lock
prevents duplicate source requests. Ordinary website presentation stays intact.

## Audit findings and fixes

- The root bridge sampled the route only on mount. It now follows the client
  pathname and publishes updated TV-mode state after transferring remote ownership.
- The mounted player sampled TV mode once. It now subscribes to the bridge's
  state changes, preserving the same video reference and playback position.
- Player keyboard listeners were removed/re-added on every render. They now bind
  once per mount and invoke current handlers. Pending focus frames are coalesced
  and cancelled on unmount; obsolete desktop chrome timers are skipped in TV mode.
- An empty season entered through `#episodes` could select the title's ready
  Resume action. Episode entry now stays on the current season when no episode
  row exists. A regression includes a playable title with an empty season.
- At player row boundaries, Up/Down now stays on the current control instead of
  jumping back to Play or Close. Revealing controls restores a usable focus target.

## Controlled browser measurements

These are desktop in-app-browser sample fixtures, not physical TV speed results.
Both revisions use the same fixture and viewport. The previous committed player
and CSS are copied only into ignored local fixtures; no old production code ships.

| Viewport | Previous bottom controls | Compact bottom controls |
| --- | ---: | ---: |
| 1920×1080 | 319 px | 116 px |
| 1280×720 | 290 px | 102 px |

Measurements are the timeline's bottom-container bounding rectangle, excluding
the separate header and transient menus/notices. The layout reserves substantially
less picture area while retaining 56–70 px transport/menu targets and readable time.

Instrumented fixture results:

- The previous player made 151 tracked listener additions and 147 removals over
  51 sampled commits. Four listeners remained active (one browsing key listener
  plus the player's keydown, keyup and blur listeners).
- The compact player kept four additions and zero removals through 73 sampled
  commits/menu interactions. It retains the same four active listeners.
- After eight compact-player exit/reopen cycles: 28 additions, 24 removals and
  the same four active listeners. No active-listener growth was observed.
- A four-second synthetic held seek advanced the preview and committed through
  the seek callback once. Time/boundary acceleration is also unit-tested.
- The sample control interactions made zero instrumented fetch calls. This does
  not measure media traffic, real provider behavior or all browser resource loads.

CPU/render timings are intentionally not compared: development tooling, differing
commit samples and host load make them unsuitable for a TV performance claim.
No measured cold-start or physical-frame-rate improvement is claimed.

## Screen and state acceptance

The browser checks use the real TV presentation with sample acquisition/history/
auth services, at 1920×1080 and 1280×720. They do not modify real accounts or media.

| Area | Engineering evidence | Remaining owner/device gate |
| --- | --- | --- |
| Shell, Home, Movies/Shows presentation | Shared shell/rails, row memory, long titles, failed artwork, bounds; source requests stay in server loaders | Sofa readability and Magic Remote comfort |
| Watchlist | Sample removal restores nearest surviving card; paging/grid regression checks | Household usage |
| Title/episodes | History-ready entry, preparation cancel, specials, paging, empty-season focus; sample failure/retry regression checks | Real movie/series preparation and resume |
| Compact player | Both sizes; nested menus, selection/opener restoration, row edges, held seek, visibility, retry/completion and close/reopen | Real stream codecs, captions/audio/quality and replacement |
| Search | Submitted query/page/result restoration; explicit form/grid movement and submit-only requests | Native TV keyboard feel |
| Settings/account/recovery | Sample sign-out cancel/failure, auth denial/setup, loading/empty/error/missing and Exit; authorization checks retained | Fresh/expired account session and offline relaunch |
| Input/accessibility | Visible named focus, labels, no horizontal overflow, native controls; reduced-motion CSS reviewed | Pointer/arrow transitions and motion perception on LG |
| Progress/ownership | Shared resume/fencing, final-flush, suspension and ownership regression coverage | Real TV↔phone progress and app-switch/relaunch |

The existing offline launcher remains ES5 and its timeout/offline/Retry/Exit tests
are retained. No new IPK is needed for the hosted UI revision. Device-code sign-in,
automatic next-episode playback and a new media engine are outside this overhaul.

## Resource and lifecycle boundaries

Browsing remains bounded to 12 items per rail, Watchlist to 30 per page, episodes
to 18 per page and Search to its existing 36-item pages. Artwork stays dimensioned
with lazy loading/fallbacks. Initial hero enrichment remains bounded; arrow focus
does not acquire media or query new metadata. Relevant observers/listeners dispose
on unmount or mode/route changes. No new production polling has been added.

The existing playback-session heartbeat and prepared-link maintenance are retained.
They protect media/session behavior; this UI pass does not remove them merely to
improve an idle-request count.

## Physical check and rollout gates

The LG CLI connection to `192.168.1.67` timed out during this pass. A request to
confirm the TV is on/current IP was sent; physical profiling requires a reachable
TV. Earlier phases' LG rendering checks do not establish acceptance of this new
compact player. Physical timings, latest-IPK relaunch and household playback are
therefore still open, along with manual approval for production.

Use [the manual checklist](../../tv/tv-manual-test-checklist.md) for the remaining checks.
The engineering pass and preview delivery do not mark those household gates done.

Validation: the final full build/test run passed all 1,281 tests. Final focused
checks passed 50 tests; TypeScript, scoped ESLint and whitespace checks passed.
Preview upload and hosted verification are recorded separately by the release script.
