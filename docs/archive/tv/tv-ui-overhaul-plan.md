# TV UI overhaul: implementation plan and completion checklist

Status: Phases 1–5 implemented; Phase 6 engineering acceptance and player refinement implemented.
Physical LG profiling, household acceptance and production rollout remain open.
Branch: `codex/lg-webos-app`. Target: hosted `/tv` interface inside the installed
LG app, with ordinary-browser TV access retained. Production remains unchanged
until an explicit merge/release request.

## Design direction

The owner's five supplied media-app references establish the direction:
artwork-led screens, quiet navigation, clear primary actions, a prominent selected
item, and readable metadata at normal TV viewing distance. Reference 1 emphasizes
poster rails and selection borders; references 2–3 emphasize an expanded focused
item and adjacent context; references 4–5 emphasize a landscape hero and large,
labeled Play/More info actions. These are design references, not source assets or
a request to reproduce another service's branding, promotional badges or rankings.

Use a near-black/navy base, high-contrast text, restrained purple accents, and
consistent rounded controls. Start with top navigation matching the references:
Home, Shows, Movies, Watchlist, Search, and a separate Settings destination.
Avoid adding an account/profile switcher until the backend supports that workflow.
Settings and support must remain reachable without competing with browsing.

Treat this as a replacement TV presentation and interaction system. Dedicated TV
components may replace shared UI where necessary; authentication, provider/source
resolution, playback state, progress ownership and resume rules remain shared.
Packaging the frontend into the IPK is a separate decision, not a prerequisite.

## Interaction contract

- **Focused** means the destination for remote OK. **Hovered** means pointer
  targeting. **Selected/current** means the active page, season or track. Give
  each a distinct state; a current navigation pill must not resemble keyboard focus.
- Focus uses a bright outline, contrast change, modest enlargement and a visible
  label. Icons grow inside a stable control footprint, so surrounding controls
  do not move. Cards reserve expansion space; transformed visual bounds must not
  change their logical directional neighbors. Initial target: 1.04–1.08 card
  scale, 1.15–1.25 icon scale, with short 120–180 ms transitions; tune on the TV.
- Every control works without a pointer. Moving the LG pointer must not steal
  remote focus repeatedly; pointer clicks and remote OK activate an action once.
  Reconcile the two input modes on deliberate movement and activation.
- Left/Right stay within a rail, action row, navigation row or player group.
  Up/Down move between named regions and restore the most recent item in each.
  No wrap at rail edges by default. Define explicit exceptions in screen specs.
- Returning from details restores the same title and scroll position. Returning
  from playback restores its launching action and refreshes progress without
  moving focus. Removed items have a documented nearest-item fallback.
- Back closes the top overlay first, then returns through screen history, and
  only offers exit from TV Home. A modal traps focus and restores its opener.
- Standard Play/Pause keys and OK have explicit behavior in the player. Browsing
  must never launch playback merely because an item gains focus or hover.
- No essential action is icon-only without an accessible name and a visible
  focused label. Default to icon plus text for Play, Resume and other major actions.

## Phase 0 — Scope and baseline

- [x] Review the owner's references and record the design/interaction direction.
- [x] Locate current shell, pages, remote handling and shared player boundaries.
- [x] Record phases, dependencies and completion gates in this document.
- [ ] Capture sanitized baseline screens and reproducible control problems from
  the physical LG: Home, title, episode picker, preparation, player and overlays.
- [x] Create a route/state inventory including signed-out entry and recovery.
- [ ] Record baseline launch time, focus response and rail movement on the LG
  55NANO81ANA (webOS 5.6.2 / Chromium 68); establish repeatable measurement steps.

Gate: each reported problem is assigned to a screen and a phase. Screenshots,
recordings and measurements stay out of Git if they contain private account data.

## Phase 1 — Visual system and interaction prototype

- [x] Define TV-only tokens for safe margins, type, spacing, surfaces, radii,
  icon dimensions, action sizes, contrast, focus borders and animation timing.
  Draft at 1920×1080, check 1280×720 and actual physical viewing distance; do not
  assume viewport pixels map directly to panel resolution.
- [x] Build a reusable TV button, labeled icon button, navigation item, card, rail, dialog,
  input and status treatment with default/hover/focus/current/disabled/busy states.
- [x] Create representative Home, title and player previews using fixture data;
  exercise artwork failure, long titles and reduced-motion preferences.
- [x] Prototype a stable landscape hero and an expanding focused card. Choose
  one browsing behavior after testing; avoid cumulative scaling/reflow or a
  second competing hero. Do not ship both competing interaction models.
- [x] Add named navigation regions, stable item IDs, focus restoration and
  modal ownership to the remote layer. Retain generic spatial navigation as a
  fallback for unconverted screens, with only one handler owning each key.
- [ ] Compare the prototype on the LG using arrows, held keys and Magic Remote.

Gate: focus is unmistakable from the sofa; enlargement never clips, changes
neighbors, hides labels or creates horizontal page overflow. This prototype is
the first visual review checkpoint before converting the remaining screens.

## Phase 2 — Navigation and browsing

- [x] Replace the shell/navigation with the new visual system and entry-focus rules.
- [x] Rebuild Home with a useful featured/continuation area and deliberate rails.
  Keep Continue Watching easy to reach; avoid a hero that pushes all useful
  content below the first screen. Label resume actions with episode context.
- [x] Apply the same browsing language to Movies and Shows, with bounded artwork
  loading and navigation that remembers the selected row/item.
- [x] Rebuild Watchlist and pagination/load-more controls; preserve the focused
  title when an item is removed and distinguish an empty list from a load failure.
- [x] Add stable title metadata/context updates on focus without fetching on every
  arrow press. Use available catalog data; fetch/cache additional detail only
  when necessary and bounded. No automatic trailer playback or new idle polling.
- [x] Implement landscape artwork where available, poster/text fallbacks otherwise;
  use gradients only for artwork legibility, never as decorative filler.

Gate: navigate to every destination, browse long rails, open a title and return
to the same place. Images loading or failing cannot move the focused target.
Implementation and browser-fixture checks are complete; physical LG browsing and
real playback-return acceptance remain open. These checkboxes track implementation,
not owner sign-off on the gate.

## Phase 3 — Title details and episode selection

- [x] Build artwork-led movie/series headers with readable synopsis and concise
  metadata. Use a clear primary Play/Resume/Next episode action reflecting actual
  playback state, with Start over secondary and Watchlist/watched actions clear.
- [x] Replace the current episode list with TV-sized season selection and episode
  cards/rows containing episode number, title, available artwork and watch progress.
- [x] Preserve specials (season 0), relevant continuation episode/page, paging,
  long season names and shows with missing metadata/artwork.
- [x] Modernize source preparation, cancellation, errors, retry and any source
  choices reachable on TV. Provide immediate feedback without exposing technical
  diagnostic data as routine interface copy.
- [x] Restore focus through preparation, playback cancellation, status updates,
  season changes and Back; do not accidentally start a second request or player.

Gate: play a movie, resume an episode, start over, select another season/episode,
cancel preparation and recover from a failed source using only the remote.
Browser fixtures verify the controls using sample acquisition/progress services;
real playback, LG remote comfort and cross-device progress acceptance remain open.

## Phase 4 — Dedicated TV player controls

- [x] Separate the TV control presentation from the general player UI while keeping
  a single playback/session/progress implementation. Verify no duplicate history
  synchronization or simultaneous player instances.
- [x] Design a readable title/episode overlay, timeline, elapsed/remaining time,
  dominant Play/Pause, seeking, and a clearly labeled Close/Back action.
- [x] Define hidden-controls behavior: OK reveals controls initially; hardware
  Play/Pause acts immediately; once visible, OK activates the focused control.
  Define Left/Right seeking and held-key acceleration without conflicting with
  timeline or menu navigation. Hide controls only when safe, never while a menu
  is open or a user is actively changing a setting.
- [x] Rebuild captions, audio, quality and other supported player choices as remote
  menus. Show only capabilities exposed by the actual source/player/TV; explain
  unavailable choices when useful. Do not promise unsupported tracks or thumbnails.
- [x] Cover buffering, source failure, subtitle failure, retry, playback completion
  and existing next-episode behavior. Define Back behavior before implementing it.
- [ ] Preserve resume fences, final progress flush, pause-on-hide, signed-in ownership
  and progress observed on a second device. Check after an app switch and relaunch.

Gate: a full play/pause/seek/menu/exit/resume cycle works on the physical LG and
progress matches Novi on another device. Visual previews alone cannot pass this gate.

## Phase 5 — Search, settings, sign-in and all secondary states

- [x] Rebuild Search entry, LG keyboard interaction, submission, results and paging;
  retain query/results when returning from a title. Avoid requests on each keystroke.
- [x] Apply the visual system to Settings, Refresh, sign-out and support entry.
  Clearly identify any action that intentionally opens the full website.
- [x] Give TV sign-in/session-expired/access-pending states readable, remote-usable
  controls while preserving desktop sign-in. Evaluate device-code sign-in as a
  separate auth feature if typing remains painful; no unreviewed auth redesign.
- [x] Cover loading, empty, missing artwork, disabled, success and recoverable errors
  on every screen. Include offline startup Retry/Exit and installed-app exit prompt.
- [x] Audit every TV-reachable dialog/menu. Convert remaining desktop controls or
  deliberately remove/link out nonessential management actions.

Gate: no reachable TV screen or overlay falls back to cramped desktop interaction;
there is a clear recovery path for sign-in, network, metadata and playback failures.

Implementation and sample-service checks are complete. Real LG keyboard comfort,
account-expiry recovery and household acceptance remain Phase 6 checks.

## Phase 6 — Physical acceptance, performance and rollout

- [x] Run the browser screen/state matrix at 1920×1080 and 1280×720 using sample
  services; record fixture limits separately from real-stream/device acceptance.
- [x] Check layout, named focus, scrolling, restoration, held seeking, menu/row
  boundaries, safe margins and overflow. Review reduced-motion rules and retain
  pointer/remote regression coverage. Physical comfort remains an owner check.
- [x] Compare the old/new player footprint in the same controlled browser fixture;
  audit resource bounds, listeners, requests and lifecycle ownership. Remove
  listener rebind churn and obsolete TV desktop-chrome timers. Record measurements
  without making an unsupported TV speed claim.
- [x] Fix client-route/display-mode ownership and empty-season focus regressions;
  add meaningful tests preserving the same video and position across mode changes.
- [x] Run regression tests for navigation/restoration/Back, player keys, auth,
  ownership/progress and cloud behavior; TypeScript, scoped lint and full suite.
- [x] Maintain feature-branch preview delivery through the release script; exact
  pushed SHA, upload and hosted-smoke evidence are in the release receipt/log.
- [x] Provide an owner walkthrough and engineering evidence in
  [manual acceptance](../../tv/tv-manual-test-checklist.md) and
  [engineering acceptance](tv-phase6-engineering.md).
- [ ] Run the latest screen/state matrix and cold-launch/rail/player timings on
  the physical LG. The CLI connection timed out during this pass; TV availability
  and current IP were requested. Earlier-phase checks cannot accept the new player.
- [ ] Complete household acceptance on the existing IPK, including Magic Remote,
  native keyboard, real-stream menus/replacement, TV↔phone progress, suspension,
  relaunch, expired sign-in and offline recovery. Verify update without reinstall.
- [ ] Merge/release to production only after the owner explicitly requests it.

Gate: the engineering pass prepares a reviewable preview. Physical profiling,
household acceptance and production approval are separate open gates; this phase
is not fully signed off merely because code or preview delivery is complete.

## Screen/state acceptance matrix

Each row requires default and focused views, pointer/remote activation, Back/focus
restoration, loading/empty/error variants where applicable, and a physical LG check.

| Surface | Phase | Completion evidence |
| --- | --- | --- |
| Shell, primary navigation, hero, shared buttons/cards | 1–2 | Browser acceptance passed; physical comfort pending |
| Home, Continue Watching and rails | 2 | Implemented; browser QA passed; LG review pending |
| Movies and Shows | 2 | Shared browsing implementation; LG review pending |
| Watchlist and removal/paging | 2 | Implemented; sample removal/restore QA passed; LG review pending |
| Movie details and primary/secondary actions | 3 | Implemented; browser QA passed; LG review pending |
| Series, seasons, specials and episode paging | 3 | Implemented; browser QA passed; LG review pending |
| Source preparation, cancel, failure and retry | 3 | Sample-service QA passed; real playback acceptance pending |
| Player, timeline, hardware keys and control visibility | 4, 6 | Compact overlay; both viewport sizes, held seek and visibility passed in fixtures; physical playback pending |
| Supported audio, captions, quality and other player menus | 4, 6 | Compact direct Audio/Captions and nested Settings menus passed; real stream/device gate pending |
| Completion/next episode and cross-device progress | 4 | Completion UI implemented; shared progress preserved; physical two-device gate pending |
| Search, keyboard, results and paging | 5 | Implemented; browser navigation/restoration checks passed; LG keyboard review pending |
| Settings, Refresh, sign-out and full-site handoff | 5 | Implemented; sample cancel/failure checks passed; real sign-out not used in QA |
| Sign-in, expired session and pending access | 5 | TV sign-in/setup/access-denied presentation implemented; existing auth rules retained |
| Startup offline, page recovery and exit dialog | 5 | Hosted recovery/exit UI implemented; existing local launcher offline tests retained |

## TV route/state inventory and management handoffs

| Entry | TV presentation and recovery |
| --- | --- |
| `/tv`, Movies, Shows, Watchlist | Shared shell, artwork fallbacks, bounded rails/grids, empty/error/retry and progress refresh |
| `/tv?view=search&q=…&offset=…` | Submit-only form, loading, results, empty/error/retry, query-preserving previous/next, per-account return position |
| `/tv?view=settings` | Refresh, local sign-out confirmation/failure, remote help, connection/support and collapsed development tools |
| `/tv/title/…` | Movie/episode/season details, preparation/cancel/retry and shared player; unavailable metadata uses TV missing/error screens |
| TV playback | Audio/captions/quality/info, unsupported states, retries, hidden controls and completion; one shared engine |
| `/login?returnTo=/tv…` | TV-sized fields; credential failure, access needing attention, missing auth setup and refresh; redirects preserve the TV destination |
| `/tv/design` | Explicit sample-only developer screen, including the real TV control layer without playback |
| TV loading, error, not-found | Readable state with applicable Retry, Home, Search and installed-app Exit controls |
| Installed app root Back | TV exit dialog, default Close focus and opener restoration; native confirmation retained as utility fallback only |
| Local IPK startup | Existing ES5 launcher tests cover offline, failed reachability, timeout, Retry and Exit; its packaged screen is unchanged |
| Account management / account creation | Explicit **Full website** links to `/account` and `/join`; nonessential TV administration is intentionally handed off |

Invitations, email confirmation, enrollment and authentication callbacks retain
existing full-website flows, normally completed on a phone/computer. Device-code
sign-in is a separate feature. Novi has no pending-approval queue/timer; TV access
feedback uses existing 403 responses and directs the viewer to email confirmation
or the owner. No auth grants, enrollment policy, database schema or credential
storage behavior changed. A lost/expired session uses the existing proxy redirect
to TV sign-in; no forced expiry or real account logout was used for layout QA.

## Code ownership and implementation boundaries

- Shell/cards/rails: `app/tv/interface-shell.tsx`, `interface.module.css`, and new
  TV-only components/tokens as needed.
- Browsing/search/settings: `app/tv/page.tsx`, `interface-settings.tsx`.
- Details/episodes/actions: `app/tv/title/[mediaType]/[tvdbId]/page.tsx` and
  `app/title-actions.tsx`; extract dedicated TV presentation where it improves clarity.
- Focus/remote/lifecycle: `app/tv/remote.ts`, `navigation.ts`, `title-focus.ts`,
  `webos.ts`, `app/tv-browser.tsx`. Preserve existing generic TV/browser consumers.
- Player: `app/watch/player.tsx`, `playback-launcher.tsx` and existing shared
  session/history APIs. Inventory current capability branches before extracting UI.
- Authentication/recovery: existing login route, TV error boundary and
  `installer/webos/launcher.js`; preserve auth and compatibility bootstrap.
- Tests: extend existing TV, webOS, player and idle-network coverage with behavior
  fixtures, rather than duplicating markup snapshots or testing CSS implementation.

No new frontend framework, database migration, provider overhaul, root access or
replacement IPK is required by this plan. Keep Chromium 68 compatibility and the
normal website intact. Any later need to change these boundaries must be recorded
with its reason and validation impact.

## Progress log

- 2026-11-01: planning baseline created from owner references and current code.
  Next deliverable: Phase 0 physical baseline plus Phase 1 interaction/visual
  prototype. User review should compare real focus behavior and representative
  Home/title/player views before expanding the design across all routes.
- 2026-11-01: Phase 1 implementation adds `/tv/design`, an authenticated sample
  preview reachable through Settings > Development tools. Home, Title, Player
  and States panels use shared TV tokens, labeled icon buttons, a dialog/input/
  status system, and sample-only interactions without streams or account writes.
  Existing TV navigation gains labeled icons and distinct current/focus states;
  existing rails gain modest artwork enlargement and deterministic row movement.
  The chosen prototype uses a stable hero plus poster enlargement, keeping logical
  focus footprints unchanged. Route-level Back restoration remains Phase 2;
  Phase 1 supplies row memory and preview/dialog restoration within the document.
  Local browser checks at 1920×1080 and 1280×720 cover long titles, rail scrolling,
  row memory, input fallback, modal trapping/opener restoration and page overflow.
  All 1,257 tests passed; final focused tests, TypeScript and scoped lint passed.
  A real remote comfort/readability review remains required before Phase 1 sign-off.
- 2026-11-01: Phase 2 puts the new browsing presentation on real Home, Movies,
  Shows and Watchlist routes. Continue Watching is first, with episode-aware shared
  playback actions; other titles link to details. One cached provider backdrop
  lookup is allowed for the initial featured title; arrow/pointer focus changes
  use supplied metadata/posters and make no metadata/acquisition requests. Broken
  landscape images fall back to posters, then text; card footprints stay fixed.
  Per-account/per-tab position storage retains up to eight route entries containing
  only IDs, indices and scroll offsets. Back/reload restores the same group/title;
  removed titles fall back to the nearest remaining index. Watchlist has bounded
  grid navigation, 30-item pages, explicit removal and distinct error/empty states.
  Closing the shared player restores its action, synchronizes history and refreshes
  the browsing page through the same restoration path. No new idle polling.
  Browser checks at 1920×1080 and 1280×720 verify restoration, scrolling, grid edges,
  long titles, failed images and removal against a sample-only local API. Playback
  is stubbed in these layout fixtures; physical playback/progress acceptance remains
  required. All 1,262 tests passed, followed by focused regressions for final changes.
- 2026-11-01: Phase 3 replaces TV title/episode presentation with artwork-led
  headers, expandable full synopses, separate playback/library action rows,
  season counts and episode artwork, summaries and progress. Specials and bounded
  18-episode paging remain intact. Shared source, resume and watched-state rules
  are reused; no manual source/provider-management screen has been added.
  TV acquisitions now start only on explicit Play/Resume, with one token-based
  preparation owner across the title and episode rows. Cancel receives focus;
  Back cancels preparation before navigating away. Failure messages offer retry
  without showing raw source URLs; unknown watched status offers a refresh.
  Watchlist failures have visible feedback. The ordinary website retains its
  existing presentation and quiet preflight behavior.
  Title restoration waits for history-ready controls, yields to early user input,
  and prevents the primary-action auto-focus from overriding a restored episode.
  Season/page links enter the episode list; an empty/unavailable list focuses its
  current season. Closing playback uses shared progress synchronization and the
  same title restoration path. Browser fixtures at both TV sizes cover delayed
  progress, specials, future releases, empty seasons, paging, cancellation, retry,
  watched updates, long titles and missing artwork. These fixtures use sample
  services rather than real streams. Physical acceptance remains required.
  Validation: all 1,266 tests passed, with final focused checks, TypeScript and
  scoped ESLint passing. Upcoming titles focus their Watchlist action when Play
  is unavailable. No real media/account mutations were used in browser fixtures.

- 2026-11-01: Phase 4 adds a dedicated TV presentation over the same video,
  session, source recovery and history tracker. Large labeled controls provide
  title/episode context, elapsed/remaining time, Play/Pause, 10-second transport,
  and Audio/Captions/Quality/Info menus. Only real stream choices are offered;
  unavailable audio/quality/caption capabilities are explained. Existing source
  replacement and supported Novi-delivery fallback remain accessible.
  During healthy playback controls hide after 4.5 seconds of inactivity. OK reveals
  hidden controls without pausing; a second OK selects the focused action. Native
  Play/Pause/Stop/Rewind/Fast-forward keys are handled before generic TV navigation.
  Up/Down move between header, timeline, transport and settings; Left/Right move
  within action rows or preview timeline seeking. Seeking starts in 10-second
  steps, increases to 30 seconds after one second held and 60 after three seconds,
  and commits through the shared seek path once on release. Menus, buffering,
  notices, pauses and active seek adjustments prevent automatic hiding.
  Back commits an active seek, otherwise closes the menu, hides controls, then
  exits through the existing final progress flush. Menus restore opener focus.
  Completion offers Play again or Close; there was no automatic next-episode
  engine in the existing player, so episode continuation still uses the refreshed
  title/Continue Watching state after closing playback. TV volume remains on the
  television remote. No new media/session/history owner or polling was added.
  Sample browser checks at 1920×1080 and 1280×720 cover control visibility,
  menus and restoration, seeking, preparation, buffering, retry, completion and
  exit. The authenticated /tv/design Player panel now uses these same controls
  with sample state, without streams or library writes. Source/delivery regression
  tests cover the TV adapter's shared seek path, one video and exit progress saves.
  Physical stream playback, app-switch/relaunch resume and cross-device progress
  remain unchecked and are required for Phase 4 sign-off.
  Validation: the full 1,270-test suite passed, followed by final focused checks,
  TypeScript and scoped ESLint. No real media/account mutations were used in fixtures.

- 2026-11-01: Phase 5 rebuilds Search, Settings and recovery using the shared TV
  primitives. Search preserves the submitted query in bounded paging/retry links
  and restores the exact result/scroll after Back. No requests run on typing or
  focus changes. Up from the first result row reaches the form even when it has
  scrolled above the fixed header; Down returns to the remembered result. Back
  from a text field returns to the submit action before navigating away.
  Settings separates account/update, remote and support help, with development
  tools collapsed. Local sign-out and installed exit dialogs default to Close,
  retain opener focus and expose failure feedback. Account and signup links are
  explicitly marked Full website. TV login reuses password sign-in, access checks
  and claim refresh, with larger fields, duplicate-submit protection and readable
  credential/access/setup failures. Standard website sign-in presentation remains.
  TV loading, error and not-found entries offer applicable Home/Search/Retry/Exit;
  no backend, permission, authentication policy or local IPK change is required.
  Browser fixtures at 1920×1080 and 1280×720 cover search submission, typing without
  navigation, paging, return position, form/grid movement, long titles, missing
  artwork, settings disclosure, sign-out cancel/failure, sample auth denial/retry,
  loading/empty/error/setup states and exit focus. Existing ES5 launcher offline
  tests remain. No real account sign-out, credential entry or media writes were
  used. Real keyboard/account expiry and household acceptance remain Phase 6 gates.
  Validation: all 1,276 tests in the full run passed; final focused navigation/auth/
  webOS checks, TypeScript and scoped ESLint passed after the form/grid refinement.

- 2026-11-01: Phase 6 engineering acceptance revises the player at owner request
  to a compact top/title/version bar, thin timeline and one bottom icon row.
  Focus/hover labels keep the smaller controls understandable; Audio/Captions are
  direct, Quality/Info move into Settings, and Try another version stays visible
  when supported. Nested menus restore their category/opener; row boundaries no
  longer jump to the default control. Deferred focus frames are cancelled on exit.
  TV keyboard listeners bind once per mount; generic desktop chrome timers are
  skipped in TV mode. Root mode follows client-side pathname changes and publishes
  a mode snapshot so mounted players change presentation without replacing video.
  The walkthrough also fixed an empty-season entry that could focus title Resume.
  Sample checks include rail and search return position, Watchlist nearest-item
  removal, preparation cancellation, specials/empty seasons, player states and
  held seeking, nested menus and Settings cancellation. Full evidence and the
  remaining device/household gates are in the two acceptance documents above.
  Physical LG profiling could not run because the paired device was unreachable.

Validation: the final full build/test run passed all 1,281 tests. Final focused
checks passed 50 tests; TypeScript, scoped ESLint and whitespace checks passed.
Preview upload and hosted verification are recorded separately by the release script.

- 2026-11-02: Progressive startup moves Home/Movies/Shows/Watchlist data behind
  the authenticated shell. Independent private section requests populate content
  as it arrives; optional initial artwork no longer blocks the page. Per-section
  timeout/retry, account checks, abort/late-response guards and focus/scroll
  preservation are covered by tests and delayed sample browser checks. Fresh
  continuation rules and the single playback engine remain unchanged. The general
  TV loading state keeps navigation visible. See `tv-progressive-startup.md`.


2026-11-02 follow-up: Home uses a separate new/popular featured carousel rather
than hovered-card details. The Home and real title-detail headers now share a
cinematic artwork/copy/action treatment. Existing media and progress behavior is
preserved; LG remote/visual acceptance remains with the owner.


2026-11-02 follow-up: add shared bottom focus clearance, primary carousel Play/More
info navigation, fresh intent-time playback targeting and account-scoped Home
presentation restoration. Client transitions and in-place refresh reduce document
flashes; physical LG comfort/perceived-speed/playback checks remain open.
