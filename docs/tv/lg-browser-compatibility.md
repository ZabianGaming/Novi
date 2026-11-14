# LG webOS browser compatibility

Target device reported 2026-10-29: LG 55NANO81ANA, webOS 5.6.2-21,
browser package version `@23.166.65…`, using Novi cloud preview.
[LG documents Chromium 68 for webOS 5.x](https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine).
The package version is not a Chromium version.

The photographed “This page couldn’t load / Reload to try again, or go back”
screen matches Vinext's default **client** error boundary. The screenshot alone
does not reveal the underlying exception; the TV reaches the application.

Identified compatibility failures and changes:

- Target only the Vite client environment at Chromium 68. Server and Cloudflare
  runtime targets remain separate. Vite's default browser target was Chrome 111.
- Initialize `globalThis` at the start of every browser chunk before framework
  code uses it. Do not depend on page-head ordering relative to async modules.
- Load selected standard core-js built-ins from the root client provider before
  rendering its subtree. In particular, home-page state initialization uses
  `Array.flatMap`, unavailable in Chromium 68. Include flat/at, fromEntries,
  hasOwn, allSettled and replaceAll for other application/library paths.
- Generate device identifiers with `crypto.getRandomValues`, retaining the
  existing ID format and saved IDs. Blocked browser storage uses a stable
  page-lifetime ID; there is no insecure random fallback.
- Catch optional device-measurement/registration failures so they cannot replace
  the entire page with the global error screen.

Verification includes isolated missing-built-in and device-startup regressions,
plus parsing generated browser chunks to reject newer optional/nullish/class
syntax. These checks do not emulate the complete TV browser or its media engine.

Physical-device acceptance is pending: reopen preview, sign in, browse/search,
open title details, start a compatible H.264/AAC source, seek and resume. A loading
fix is not evidence that every codec, subtitle or remote-control interaction is
supported. The playback Web API compatibility pass below covers the missing
cancellation helpers; physical-TV acceptance remains required.

## Follow-up branch and acceptance checkpoint

`codex/tv-browser-ui-compatibility` starts from the main merge on 2026-10-29.
The owner confirmed preview login now works on the reported LG TV. Starting a
movie then displayed `throwIfAborted is not a function`; cancellation helpers are
used in acquisition/resume before the media decoder is reached. Actual playback
support is still unproven.

1. Audit the browser playback/request path for missing cancellation APIs together
   (`throwIfAborted`, `reason`, `timeout`, `any`). Preserve cancellation, bounded
   retries and cleanup while adding compatible implementations.
2. Test a known-compatible H.264/AAC source and a representative TorBox HLS source
   on the TV: sustained playback, pause, seeks, fullscreen, resume and re-entry.
   Stop and reassess if persistent decoder, memory or engine failures remain.
3. After playback acceptance, add TV identification with capability checks and a
   manual TV-mode override. Do not infer a TV solely from screen width.
4. Adapt layout and controls for couch viewing and arrow-key navigation: readable
   text, usable controls, visible predictable focus and consistent Back behavior.
   Preserve desktop and mobile interaction paths.

This sequence is the acceptance plan. The API pass below implements the first
stage; it does not claim physical-TV playback acceptance or a TV UI redesign.

## Playback Web API pass — 2026-10-29

- Supply missing `AbortSignal.reason`, `throwIfAborted`, `timeout` and `any` from
  the root browser compatibility layer. Keep the native controller and fetch
  signals, preserve first-abort reasons, remove combined-source listeners after
  cancellation and avoid overflowing long timer delays. Native implementations
  are retained on modern browsers. This is a targeted fallback for Novi's request
  paths, not a replacement for the browser's networking implementation.
- Supply `Response.json` for streamed acquisition results, secure UUID v4 creation
  via `crypto.getRandomValues` for viewing-history IDs, and core-js `queueMicrotask`
  for the player's initial session setup. No insecure random fallback is used.
- Exercise actual Watch Now, saved-source lookup, bounded TorBox retry and progress
  parsing with legacy API fixtures. Verify closing playback stops retries and
  cleans the retry timer, combined cancellation removes listeners, existing native
  APIs stay unchanged and queueMicrotask schedules session setup asynchronously.

Next physical check: reopen preview on the LG TV and retry the same movie. If a
stream starts, test H.264/AAC and provider HLS samples for sustained playback,
pause, seek, fullscreen and resume. Record decoder/network errors separately from
JavaScript failures. TV detection and remote/layout work remain subsequent work.


## Player sizing pass - 2026-10-29

The owner reported that the next preview attempt played audio and advanced the
clock, but showed a black picture with controls grouped in the upper-left portion
of the screen. The preview session selected a direct MP4; it had no stored codec
probe or client diagnostic events, so a video decoder failure is not established.

The player overlays depended on `inset`, and the launch dialog used only
`100dvh` for height. Add explicit top/right/bottom/left edges and a `100vh`
fallback. Keep modern dynamic-viewport declarations after their fallbacks, and
supply basic spacing/menu sizing when CSS math functions are unavailable. Set the
CSS module transform and CSS minification targets to Chromium 68; otherwise the
optimizer recombines edge fallbacks into unsupported inset declarations.

A local browser fixture using the actual player stylesheet with unsupported
inset/dvh/math declarations and flex gaps removed measured the video and overlays
at 1920x1080, with controls centered and along the bottom. The modern phone
fixture measured 390x844. This checks CSS fallback behavior in a modern engine;
it does not emulate the LG decoder or confirm physical-TV playback.

Client diagnostic snapshots now include rendered video width/height, viewport
width/height and fullscreen state through the existing bounded, allowlisted
endpoint. Intrinsic frame dimensions and decoded/dropped frame counts remain
available. These measurements contain no source URLs or raw error messages.

Next physical check: reopen preview and retry the same movie for at least 30
seconds, then toggle fullscreen. Confirm both picture and sound and that controls
span the screen. If audio continues with a black picture, inspect rendered size,
intrinsic video dimensions and frame counts; compare another source or the
existing compatible delivery path before choosing a codec-specific workaround.


## TV browsing and remote input - 2026-10-29

The owner confirmed the sizing release restored picture and sound on the LG TV.
The next physical screenshots show crowded navigation and oversized artwork.
Chromium 68 does not support flex gap or aspect-ratio; TV rules now use explicit
margins and artwork heights. At 1920px, navigation uses a single 100px header;
at 1500px and below it uses a 144px header with a separate navigation row.
Continue Watching uses 280x158 artwork and poster rails use 180x270 artwork.

A browser-only bridge detects webOS/NetCast and other TV user agents, not screen
width alone. User Settings > Display and remote provides Automatic, TV and
Standard modes, saved only in this browser. Blocked storage keeps automatic
recognition active. TV mode installs and cleans up its own input listeners.

- Arrows rank controls by screen geometry, favoring the same row or column.
  Obscured content behind the fixed header does not compete with navigation.
  Focus scrolls offscreen rail items into view and uses a visible focus ring.
- Open native dialogs and search contain spatial focus. Pointer-open controlled
  account menus enter their own controls. Existing component menu key handlers
  retain priority. Text editing, range and select arrows remain native; the
  catalog search input explicitly opts into Up/Down movement to its other controls.
- OK uses native Enter activation, with one synthetic activation for legacy
  keyCode-only events. Back code 461 maps to existing Escape handlers and native
  dialog cancellation. TV playback settings close before the player itself.
  Native browser Back remains browser-owned if no key event reaches the page;
  this is a hosted website, not an installed webOS application.
- Pointer recovery waits 80ms for a native click before activating a short press
  (at most 800ms and 18 CSS pixels of movement). The release may be just outside
  the original control, but never over a different control. Scrolling, longer
  drags, pointer cancellation, disabled controls and removed elements prevent
  recovery. A delayed native click is suppressed for at most 500ms, and a new
  press clears that suppression. This behavior is installed only in TV mode.

Validation: full app build and 1,187 tests passed before final focused input
adjustments; focused navigation/legacy playback tests, TypeScript and lint pass
on the final changes. A local browser fixture exercised the actual input module
and actual styles with unsupported legacy CSS removed at 1920x1080 and 1280x720.
Its 14 input checks covered row navigation while scrolled, text/range preservation,
pointer-open menus, modal containment, Back, keyCode-only OK, normal/small-drift/
edge-drift/long/cancelled gestures, duplicate prevention and listener cleanup.
These checks do not emulate the LG remote or its browser-owned key handling.

Next physical acceptance: reload preview, check the header and artwork, browse
rows with arrows, select with OK, open search and use Down from its text box,
close menus/player using Back when delivered, and test slight pointer movement.
Confirm the existing working playback still has picture and sound.

Reference: https://webostv.developer.lge.com/develop/guides/magic-remote
and https://webostv.developer.lge.com/develop/guides/back-button (key codes apply
when delivered to a web page; browser-owned behavior still needs device testing).


## TV focus refinements - 2026-10-29

The owner confirmed TV layout improvements and requested fewer focus stops,
clearance from the browser URL bar, and direct focus on the title play action.

- Slideshow controls remain pointer-accessible, but their container opts out of TV
  arrow selection. Media-card quick-action containers are hidden only in TV mode.
- A fixed 96 CSS pixel buffer sits above the TV header controls. Header height
  includes that buffer, and featured height grows by the same amount. Browser
  toolbar visibility is not reliably exposed to the page, so the buffer remains
  when the URL bar is hidden. Recheck actual clearance on the physical TV.
- The TV-only remote installer watches title action readiness after viewing
  history loads, focusing Play/Resume once per rendered title. It does not click
  or start playback. Pointer, key or wheel interaction cancels pending focus;
  disabled actions and open overlays never receive automatic focus. Observation
  and animation-frame work are cleaned up when TV mode stops.

Validation: focused TV/card/featured/mobile/startup regression checks, TypeScript
and scoped lint; browser fixture using the actual TV input modules and stylesheet
confirmed initial Play focus, Down skipping slideshow controls into the media row,
hidden card menus and the 240px two-row header at 1280x720. This confirms page
layout and input behavior, not browser-toolbar behavior on the physical TV.


## Toolbar clearance adjustment - 2026-10-29

Physical-TV screenshots showed excessive space above navigation, particularly
with the URL bar hidden. Reduce `--tv-browser-inset` from 96px to 48px. All header,
featured-height and focus offsets derive from that variable, so the page reclaims
48px without changing navigation targets or input behavior. The buffer remains
fixed; final URL-bar clearance still needs physical-TV confirmation.


## Automatic TV playback fullscreen - 2026-10-30

TV-mode Play/Resume now requests fullscreen synchronously in the launcher's
original button gesture, immediately after priming media and before acquisition
awaits. The visible document root is the fullscreen target: the retained player
is initially in a closed dialog, and requesting fullscreen on that hidden surface
would fail. The prepared modal opens later within the fullscreen document.

A small ownership lease exits only fullscreen requested for this playback on
close, acquisition failure, cancellation or unmount. If cancellation precedes a
successful asynchronous request, its completion exits fullscreen too. Preexisting
fullscreen and another element's fullscreen are preserved. Standard APIs are
preferred with legacy WebKit methods as a fallback. Missing or denied fullscreen
is contained and playback continues with its existing manual fullscreen control.
Desktop/mobile requests remain unchanged unless the user selects TV mode.

Validation: startup/legacy playback and fullscreen regressions cover synchronous
request order, non-TV/preexisting behavior, rejection, missing methods, delayed
completion, idempotent close, ownership, exit errors and void-returning WebKit APIs.
A real browser-click fixture entered fullscreen, opened a prepared modal after a
short delay, and exited fullscreen when Close was selected. TypeScript and scoped
lint pass. LG remote Play/Resume still needs physical-TV acceptance.

Reference: https://fullscreen.spec.whatwg.org/ (transient activation and top-layer
requirements). Fullscreen starts during preparation so the original gesture can
be used; no extra user click is needed when the browser accepts the request.
