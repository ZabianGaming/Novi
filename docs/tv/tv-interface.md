# Dedicated hosted TV interface

**Current state (2026-11-13):** every TV surface (hosted `/tv`, LG webOS and
Samsung Tizen) runs the shared standalone client in `installer/webos/standalone/`,
served at `/tv/app`. `/tv` and `/tv/title/...` redirect there. The React TV screens
and the `/tv/design` preview described below were retired; the phase notes are kept
as history.

The next design iteration is tracked in the
[TV UI overhaul plan and checklist](../archive/tv/tv-ui-overhaul-plan.md). The initial interface
below is the baseline, not completion of that overhaul.

Phase 1's authenticated sample preview was at `/tv/design`, also linked from
Settings > Development tools. It exercised proposed Home/title/player layouts,
focus, dialogs and control states without playing media or modifying the library.
The real player and complete browsing redesign follow in later phases.

Phase 2 applies the browsing design to the real Home, Movies, Shows and Watchlist
screens. A stable hero shows focused-title context, using one initial landscape
lookup and poster/text fallbacks. Continue Watching has direct shared playback
actions; other hero actions open details. Cards retain stable focus footprints.
Watchlist supports removal and 30-item pages with column-aware remote navigation.
Back/reload restores the title, rail position and page scroll from bounded,
account-scoped session storage. After playback closes, shared history synchronizes
and the page reloads with its launching action restored. Physical LG acceptance
is still required; browser layout fixtures use sample data and a stubbed player.

Phase 3 applies artwork-led headers and dedicated controls to real movie/series
details. Seasons show episode counts; episode rows include artwork, summaries,
progress and explicit Play/Resume/Start over/watched actions. TV source preparation
is user-triggered, with one acquisition owner across the page, focused Cancel,
Back cancellation and readable retry feedback. The shared source and resume rules
remain authoritative. Title-page focus restoration waits for history readiness,
and season/page links enter the episode list. Physical playback acceptance remains
open; the actual player-control overhaul is Phase 4.

Status: first TV interface implemented; physical browsing/playback acceptance
pending. Branch: `codex/lg-webos-app`.

Open `/tv` on the hosted preview. The installed LG app enters this interface
automatically when relaunched: its original `/` launch URL is redirected in the
early installed-app bootstrap. Existing 0.1.0 IPKs do not need reinstalling.
New 0.1.1 IPKs launch `/tv` directly. The ordinary website is unchanged.

## First version

- Home, Movies and Shows: Continue Watching, Watchlist, Trending and new-release
  rows, filtered by type where appropriate. Rails show at most 12 titles each.
- Watchlist: account-owned saved movies/shows, paged 30 at a time.
- Search: explicit remote-keyboard form submission, real TVDB results and bounded
  result pages. No request for each keystroke or background discovery request.
- Title pages: overview, primary play/resume/next-episode action, watchlist and
  watched status. Series have season links and 18 episode rows per page; Continue
  Watching opens the relevant season/page. The existing preparation, source
  selection, player, resume fences and progress APIs remain authoritative.
- Settings: signed-in account, Refresh, local-device sign-out, remote guidance
  and an explicit link to account settings in the full website.

TV pages have their own server-rendered shell and stylesheet, without the
desktop/mobile featured carousel, account menus, administrative controls or
recommendation-refresh effects. Plain links stay within `/tv`; this also avoids
the current webview's nonfatal framework link-prefetch issue. Existing spatial
navigation handles arrows, OK, focus and rail scrolling. All assets still target
Chromium 68. No iframe, root privileges or new device credentials are needed.

TV title actions share one player and one progress synchronization across the
page. Download, playlist and maintenance actions are omitted from their rendered
TV variant; the standard website retains those controls. The title screen still
shares the general playback-control module and player bundle. This release does
not claim measured speed or memory improvements; further profiling/code splitting
can follow physical acceptance.

The separate offline-download worker/sync loop does not start on TV routes or
inside the installed LG app. Online playback history continues through its
existing authenticated paths. TV Home refreshes when restored from the browser's
back/forward cache. There is no new idle polling.

## Ownership and routing

Every TV server page requires the current approved Novi user before loading
personal data. Stores receive that user's ID, never an ID from a query parameter.
The proxy keeps TV pages private/no-store. Metadata IDs and pagination are
validated/bounded; search is escaped by React. Native package identity is only a
presentation hint and cannot bypass authentication or per-account ownership.

Installed Back gives menus/dialogs/player priority, navigates within TV pages,
and asks to exit at TV Home. Normal browser Back is retained for visitors using
the TV interface in a browser. The hosted UI can update on relaunch without
replacing the IPK; Developer Mode expiration remains a separate LG requirement.

## Acceptance

1. Fully close and reopen Novi Preview. Confirm the six-item TV navigation.
2. Move with arrows and pointer, including the last card in an overflowing row.
3. Open Continue Watching, a movie and a series. Check selected season, episode
   paging, Play/Resume, Start over, Cancel preparation and Back from playback.
4. Search for a title using the LG keyboard; navigate results and return.
5. Save/remove a watchlist title and verify it in the full website.
6. Check progress on another device after TV playback; return to TV Home and
   confirm the row refreshes. Switch apps while playing and check pause-on-hide.
7. Check Settings and sign-out only when ready to test another login.

Automated coverage exercises authorization before data access, per-account store
arguments, route bounds, dedicated search/settings paths, episode paging, shared
player rendering, omission of desktop management controls, old-IPK redirects,
Back, legacy syntax and TV exclusion from offline polling. Compiled cloud checks
verify signed-out TV redirects and private/no-store responses. Browser fixtures
exercise the real shell/CSS and remote handler at 1280x720 and 1920x1080; these do
not emulate the physical media engine or establish playback acceptance.

Validation on 2026-11-01: application build and all 1,252 tests passed after
updating the older offline-sync fixture for the guarded worker helper. Final
focused TV checks, TypeScript and scoped ESLint also passed. Hosted rollout and
physical acceptance are tracked separately from these automated results.
The compiled workerd fixture also passed the signed-out TV checks with redirect
following disabled, verifying the redirect itself and its private/no-store header.

### TV playback controls

TV playback uses a compact presentation over the shared Novi video/session and
progress engine. A thin timeline sits above one icon row; focused/hovered icons show
labels. Try another version stays in the top bar when supported. Audio and Captions
are direct controls; Quality and Info are inside Playback settings. OK reveals hidden controls; once visible it activates the focused
action. Up/Down moves between the title/Back row, timeline and compact transport/menu row.
Left/Right on the timeline (or from hidden controls) previews a seek; releasing
commits once. Held seeking accelerates from 10 to 30 to 60 seconds. Hardware
Play/Pause works immediately; Stop exits. The TV remote controls system volume.
Back closes an open menu first, then hides controls, then exits playback and saves
progress. The explicit Close playback button exits directly. Controls remain
visible while paused, buffering, showing a notice, adjusting a seek or using menus.
Audio, captions and quality reflect actual stream capabilities. Info preserves
supported Novi fallback controls; version replacement remains available where
supported. Completion offers Play again/Close, with episode continuation through
the title and Continue Watching screens after the shared history refresh.

Settings > Development tools > TV design preview > Player exercises these same
controls using sample state only. It makes no playback or library changes. A real
LG play/pause/seek/menu/exit/resume cycle and progress on another device are still
required before accepting Phase 4.

### Search, settings and recovery

Search submits only with Search/keyboard Enter. Its query, result page and selected
result survive a title round-trip. Previous/Next and Retry keep the query. Up from
the first result row returns to the search form; Down from the form returns to the
remembered result. Back while editing leaves the field before page navigation.
Settings groups account/update, remote and support tools. Sign-out affects only
this device, uses a TV confirmation and reports failures. Account/signup actions
are labeled Full website; invitation/email/enrollment work stays on a phone or
computer. TV password sign-in retains existing access checks and claim refresh;
403 feedback asks for email confirmation or owner help, without inventing an
approval queue. Device-code sign-in is not part of this UI phase.

TV page loading, missing-title and error states offer appropriate Home/Search/Retry
and installed-app Exit actions. Installed root Back opens a styled exit dialog;
Close receives initial focus and Back restores the opening control. The packaged
ES5 launcher already provides offline/reachability Retry/Exit and is unchanged,
so these hosted UI updates require no replacement IPK. Physical keyboard comfort,
expired-session behavior and full playback/progress acceptance remain Phase 6.

### Acceptance and release

The Phase 6 engineering pass and compact-player measurements are recorded in
[tv-phase6-engineering.md](../archive/tv/tv-phase6-engineering.md). Use the
[manual checklist](tv-manual-test-checklist.md) for household testing. The latest
physical LG profiling and real TV/phone playback gates remain open: the paired TV
was unreachable during this pass. No physical performance improvement or final
household approval is claimed. Production still requires an explicit owner release.

### Progressive startup

Home, Movies, Shows and Watchlist render the shell/placeholders before loading
content. Continue Watching, Watchlist and discovery finish independently; one
initial backdrop is optional and deferred. Failure and Retry belong to the affected
section. Existing fresh progress/resume rules remain shared; no personal snapshot
cache or idle polling is added. Late responses preserve active focus/scroll and
are discarded after navigation or an account change. The TV loading boundary
retains navigation for other routes. See [startup details](../archive/tv/tv-progressive-startup.md)
for ownership, bounds, timing limits and verification. No replacement IPK is needed.


### Featured Home and matching details (2026-11-02)

Home now has an independent new/popular carousel using the existing featured-pick
rules. Row focus no longer drives Home’s hero. Previous/next and pause controls
work with the TV remote, and the selected feature survives Back within the tab.
Home and title details share wide artwork, shaded copy and rounded actions.
Movies/Shows and Watchlist retain their focused-card context. See
[progressive TV startup](../archive/tv/tv-progressive-startup.md) for loading and rotation bounds.


### Watched status and title controls (2026-11-02)

Online progress reads and watched/unwatched saves no longer require the optional
offline modules to initialize successfully. When available, those modules retain
the existing outbox merge/retry behavior; account checks and resume fences still
apply. Episode controls show loading until history is ready. The title toolbar
orders playback, Watchlist, watched status and Start over in one navigation row.
Long hero descriptions stay clamped without a full-synopsis dropdown.

Regression checks cover watched episode read/unwatch/watch/reload with rejected
offline initialization. Sample browser checks verify a single horizontal action
row and Right-arrow navigation at 1280×720 and 1920×1080. Confirm the original
episode-status symptom on the physical LG after deployment.
