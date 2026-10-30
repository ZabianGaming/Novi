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
supported. Newer Web APIs (for example AbortSignal static helpers in recent-search
requests) still need verification/fallback work if those paths fail on the TV.
