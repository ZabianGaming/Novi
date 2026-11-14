# LG webOS app pilot

Status: first IPK installed and login startup confirmed on the owner's LG.
Dedicated TV interface implemented; browsing/playback acceptance pending.
Branch: `codex/lg-webos-app`, created from `origin/main` on 2026-11-01.

Owner acceptance update: installation succeeded, but the login page briefly
appeared before Vinext's default client error boundary. The earlier Chromium 68
polyfills are present. Optional service-worker setup and native identity reads
now guard synchronous exceptions as well as rejected promises; tests reproduce
these restricted-API failures. This is startup hardening, not confirmation of
the TV's exact exception. Retest by fully closing/reopening the existing app;
if it persists, inspect the first console error before making further changes.

The subsequent CLI connection succeeded on the LG 55NANO81ANA (SDK 5.6.2,
firmware 04.64.00). Remote inspection captured `Object.hasOwn is not a function`
inside Vinext startup, before provider-level core-js initialization. The client
chunk preamble now supplies Object.hasOwn alongside globalThis. Injecting that
exact fallback before a test reload restored the installed TV's login screen
(login form present, default error boundary absent). A fresh app launch without
debugger injection follows deployment to verify the shipped change. Offline
static modules also emit a nonfatal legacy-syntax error; offline downloads are
not part of this TV pilot. Sign-in and playback acceptance remain pending.

## Install the standalone preview

Run `npm run build:webos -- standalone` and install
`dist-webos/standalone/org.novi.tv.standalone_0.6.5_all.ipk`. Launch **Novi
Standalone Preview** and use your invited preview account. This app has its
own ID and can be compared against both existing packages.

Search, Home, Movies, TV Shows, My Watchlist, Playlists, Settings and title details render locally. Press Left at the start of a row to open the sidebar and Right to return. Focused titles update the browsing preview, and episodes appear in a horizontal row. Supabase verifies sign-in and Cloudflare
loads the authenticated viewer's Continue Watching and Watchlist, plus catalog
rows. The access token stays in memory. The app saves and rotates a refresh token
in app storage to restore sign-in. To verify upgrade retention, sign in on
0.3.1 and install a later IPK over it without uninstalling. There is no service key in the IPK.
**Play on Novi** opens the packaged player and uses the standalone session for stream selection and progress sync. Watchlist, playlist and watched changes also save in the standalone UI.

On the TV, test sign-in, arrows across populated rows, opening a detail and
returning with Back. Compare navigation once artwork has loaded and again while
rows are filling. Confirm the same account's saved titles appear in both apps.

## Install the packaged navigation prototype

Run `npm run build:webos -- prototype` and install
`dist-webos/prototype/org.novi.tv.prototype_0.1.0_all.ipk` in webOS Dev Manager.
Launch **Novi TV Prototype**. Its separate app ID lets it sit beside Novi Preview.

Home, its sample library, and the sample title dialog are inside the IPK. Home
works offline and makes no startup network request. Try holding Right across a
row, moving Down and back Up, and opening and closing a title with OK and Back.
Compare those actions with Novi Preview on the same TV. The prototype is a
navigation baseline. **Open Novi Preview** hands off to the hosted app for
real sign-in, playback, and progress.

## Install the first preview

Build with `npm ci`, then `npm run build:webos -- preview`. The official LG CLI
is pinned as a development dependency; no global SDK installation is needed.

File: `dist-webos/preview/org.novi.tv.preview_0.1.1_all.ipk`.
App title: **Novi Preview**. App ID: `org.novi.tv.preview`.
Server: `https://novi-cloud-preview.kellar-drew.workers.dev`.

The dedicated [TV interface](tv-interface.md) is hosted at `/tv`. Existing 0.1.0
installations enter it on relaunch without reinstalling; 0.1.1 launches it
directly. Ordinary browser visits keep the full website unless `/tv` is opened.

1. Keep the TV's Developer Mode session active and Key Server enabled.
2. Open the same webOS Dev Manager/device connection used to install Hearth.
3. Choose **Install**, select the IPK above, then launch **Novi Preview**.
4. Sign in using an approved Novi account if prompted; do not assume the separate
   browser's session will carry over. The package contains no account password, provider key or
   server secret. Session persistence across app/TV restarts needs TV acceptance.
5. Browse and play a known-compatible source. Pause, seek, exit playback, reopen
   the title and check its resume position on another Novi device.

The package uses LG's hosted web-app approach: a small local launcher navigates
directly to the HTTPS site, without an iframe or external browser launch. Normal
Novi authentication, authorization, acquisition and playback/progress code run
on the hosted origin. This branch does not include the Stremio pilot.

## Current behavior

- The launcher checks offline status and makes one bounded eight-second network
  request before handing off. That credential-free, no-CORS request verifies
  reachability only: an opaque response cannot establish HTTP health or sign-in.
  Failure offers remote-accessible Try again/Exit controls. Once navigation has
  handed off, hosted-page/network failures use the web engine's behavior; relaunch
  the app to recover. There is no background network loop or download service.
- The native `PalmSystem.identifier` identifies the Novi package for presentation
  and lifecycle behavior across login/navigation. It is never an auth mechanism.
  Installed Novi always uses TV mode, with the browser-toolbar inset removed.
  Existing website TV/Standard preferences remain browser-specific.
- Arrows/OK use existing Novi remote navigation. Back first yields to menus,
  dialogs and the player. Outside overlays it navigates back; at Home/Login it
  asks to exit. The IPK requests Back key delivery with `disableBackHistoryAPI`.
- On app hiding, playing videos pause before existing progress/session handlers
  run. Returning does not auto-resume. Abrupt power loss can still lose recent
  updates. Playback compatibility is the existing LG web engine's compatibility;
  an IPK adds no codecs, transcoder, native decoder or Stremio dependency.
- Cloud UI/API changes arrive on a fresh page load/relaunch without reinstalling
  the IPK. Changes to the launcher, package metadata, permissions or icons need
  a new package/version. Running pages are not hot-updated during playback.

## Packaging and releases

`installer/webos/` contains launcher sources, package metadata and PNG icons
derived from Novi's existing `public/novi-mark.svg`. `scripts/build-webos.mjs`
uses an explicit file allowlist and rejects unexpected staging files. It only
accepts the fixed preview and production targets, not arbitrary URLs or secrets.
The IPK and build receipt live under ignored `dist-webos/`.

The receipt includes destination, app ID/version, Git revision, dirty flag and
IPK SHA-256. For a delivered build, rebuild after committing/pushing so the
receipt identifies a clean revision matching the hosted release. The official
packager also supports `npx ares-package --info-detail <path-to-ipk>`.

The production build command is `npm run build:webos -- production`; it uses the
separate `org.novi.tv` ID/title **Novi** and production URL. This builds a file
only: it neither installs on a TV nor deploys production. The initial delivery
is preview only. Preview is shared by feature branches and follows whichever
revision is most recently deployed there; use the stable production target only
after owner-requested release/acceptance.

Developer Mode installations are still temporary. Renew before expiry; LG can
remove developer-installed apps when the session disables. Installing an IPK
does not bypass that rule or publish the app to the store.

## Acceptance checklist

- Install/launch from LG Home and Hearth. Confirm title and icon.
- Verify login, typing with the LG keyboard, logout and persistent login after
  app relaunch and TV restart. No credentials should be requested by the launcher.
- Confirm arrows/OK/Magic Remote pointer, visible focus and Back behavior on
  title pages, search, settings, menus and playback. Test root exit cancellation.
- Test picture/sound, pause/resume, forward/back seeks, English subtitles and
  source switching. Compare a compatible MP4 with provider HLS; record failures
  separately. The Stremio sample test does not establish Novi player acceptance.
- Switch to LG Home/another app during playback: confirm audio stops, progress
  saves and playback stays paused on return. Cross-check resume on desktop.
- Launch with the network disconnected and test Retry after reconnecting.
- Reopen after a cloud UI update; confirm the installed shell remains usable.

Known target from the existing browser work: LG 55NANO81ANA, webOS 5.6.2-21
(Chromium 68). See [browser compatibility](lg-browser-compatibility.md).

Validation on 2026-11-01: full application build and 1,246 tests passed;
TypeScript and scoped ESLint passed. The focused 22-test TV set covers installed
identity, Back/overlay priority, suspension, launcher offline/failure/handoff,
legacy syntax, existing navigation and fullscreen. LG CLI 3.2.6 built and
inspected the IPK. A browser fixture verified readable launcher error controls
and arrow focus. These checks do not emulate the LG app runtime or media engine.

References checked 2026-11-01:

- [LG hosted web apps](https://webostv.developer.lge.com/develop/getting-started/web-app-types)
- [LG app metadata](https://webostv.developer.lge.com/develop/references/appinfo-json)
- [LG Back behavior](https://webostv.developer.lge.com/develop/guides/back-button)
- [LG Developer Mode](https://webostv.developer.lge.com/develop/getting-started/developer-mode-app)

The standalone package includes its own player. Playback requires a webOS-compatible stream selected through Novi Cloud.

## Shared hosted TV interface

`/tv` and `/tv/title/:mediaType/:tvdbId` now lead to `/tv/app`, which serves the canonical `installer/webos/standalone/index.html`. The website and IPK use the same `launcher.css`, `launcher.js`, `player.js`, icons, navigation, caches, episode controls and playback overlay. Changes to those files apply to both delivery targets; no manual UI copy is needed. The website has no React hydration or desktop shell around this client. Older React TV components remain for existing supporting screens/design fixtures, rather than being the active browsing UI.

`build/tv-assets.ts` bundles those exact files into an allowlisted asset endpoint. This avoids RSC treating a CSS import in a route as a component. Assets use content ETags and revalidation; HTML and personal API responses are private/no-store. TV detection at the homepage enters `/tv`, honoring the browser's Standard display override.

The website uses normal Novi cookie sign-in, then `/api/v1/tv/browser`. The installed IPK still uses bearer-only `/api/v1/tv/standalone`. Both adapters share `standalone/handler.ts`; browser mutations require a same-origin Origin header and every browser operation verifies the account that bootstrapped the page. A changed account reloads the shell before any mutation. Browser Home catalog keys are account-scoped. The website retains its regular login flow and hides IPK update controls because deployments update its interface automatically.

Validate with `node --test tests/hosted-tv.test.mjs tests/webos-app.test.mjs tests/tv-interface.test.mjs tests/tv-bootstrap.test.mjs`, then cloud build/runtime checks. Real TV acceptance should cover Home, search/public playlists, title links, season changes, playback/progress, sign-out and re-entry. Browser media decoding remains dependent on the TV's supported formats.
