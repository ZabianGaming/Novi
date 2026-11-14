# Novi family media roadmap

Last reviewed: 2026-10-12. Working branch: `codex/local-backend`.

## Purpose and scope

Novi is a private family media tool for browsing, organizing, requesting, and playing media we own across our computers, phones, tablets, and televisions. TorBox is the first acquisition/remote streaming provider. A shared server should later retain selected media and prefer those files for playback. We are not preparing a public product release, billing system, or app-store launch.

This is the current source of truth for goals, priority, and verified status. The three documents in `spec/` preserve detailed architecture proposals; their release numbers and completion criteria are historical targets, not evidence of shipped features. Where their delivery scope conflicts with this roadmap, this family-use scope takes precedence. Check source and runtime behavior before marking a milestone complete.

## Current state

Novi is a useful local alpha. The web catalog, movie/series details, TorBox playback, resume controls, watchlist, and user-owned playlists are implemented. The recent pause/quality fixes were confirmed by the owner. The server has local library, retention, source selection, task, device, and diagnostic infrastructure, but the complete family deployment and device matrix have not been validated.

| Capability | Status | Evidence / remaining work |
| --- | --- | --- |
| Local web + media worker | Working on this computer | Separate local branch and own TorBox credentials; loopback worker on 3101. |
| Movie / series browsing and details | Implemented | TheTVDB, seasons/episodes, persistent navigation, compact title layout. |
| Playback pause, resume, quality | Fixed and owner-confirmed | Known-duration video transcodes use VOD manifests; requested quality and device sizing feed encoding. Broader codec/device tests remain. |
| Fullscreen, controls, ±15 seconds | Implemented and browser-checked | Delayed single-click separates it from double-click fullscreen; mobile controls fit. |
| Watchlist and playlists | Implemented | Playlist ownership is checked server-side, with database persistence and backup support. Without configured auth, all requests use `local-owner`. |
| Movie collection rows | Implemented | Official TheTVDB membership, release order, current title excluded, Star Trek groups combined, arbitrary unofficial lists ignored. |
| Movie recommendations | Implemented with optional provider | TMDB movie recommendations when a read token is configured; TheTVDB related genres otherwise. Exact IMDb → TVDB mapping; no watch history sent to TMDB. Live TMDB integration still needs a token and verification. |
| Compact homepage feature | Implemented | Content-sized feature replaces the previous 78vh / 72vh presentation. |
| Real family accounts | Implemented; lifecycle/account-isolation QA remains | Supabase invitations and roles exist. Missing/partial config now locks server access; local-owner identity is reserved for explicit automated tests. Family session/revocation tests remain. |
| Per-user TorBox accounts | Planned | Settings can swap the server-wide key. This is not per-user credential selection or concurrent account isolation. |
| TorBox cache-first acquisition | Implemented; fixture-validated 2026-10-12 | Local/ready copies first, then suitable cached search results, then unfinished/new downloads. See [cache priority](docs/playback/torbox-cache-priority.md). |
| Playback-first title pages | Implemented 2026-10-12 | Prominent Watch/Resume, Watchlist/Playlist actions, compact mobile overview, season picker and episode cards; preparation stays on the title page. |
| Reference mobile redesign | Implemented; browser-checked 2026-10-12 | Four-button navigation, Continue Watching feature, TV list/movie grid, title tabs, dedicated Watchlist/history, Profile and More menu. Recent searches are browser/account-scoped; filters sort loaded titles. Real iPhone review and install manifest remain. |
| Download to phone Files | Implemented; fixture/browser-checked 2026-10-12 | Per-device Downloads, owned MP4 exports, preparation/cancel/retry and signed native Safari handoff. Compatible-source preference; no whole-file browser sharing. SDR H.264/AAC, no subtitles; physical iPhone retesting remains. See [device downloads](docs/playback/device-downloads.md). |
| Offline Files player / progress sync | Implemented; fixture/browser-checked 2026-10-12 | Cached player shell opens an MP4 from Files without copying/uploading it; confirmed title/episode matching, device resume and durable account-bound sync. Newer server progress wins. Whole catalog is not available offline; physical iPhone acceptance remains. See [offline player](docs/playback/offline-player.md). |
| Retained files / storage repository | Partial | Retention policies, library transfers, local roots, and local/R2/TorBox source providers exist. End-to-end storage verification and dependable fallback are still required. |
| Secure remote access | Planned | Network/discovery settings exist; no remote service was deployed for this work. |
| iOS home-screen app | Planned | Responsive web UI and HLS foundations exist; install manifest, icons, authenticated lifecycle and real-device QA remain. |
| Installable TV apps | Planned | Device/source/playback contracts exist; no shipped TV client or remote-control UX is verified. |
| Operational reliability | Partial | Admin/task/transcode diagnostics exist. Backups, unattended restart, disk quotas and simultaneous playback need hardening. |

## Prioritized goals and acceptance checks

### 1. Identity, household profiles and secrets

- [x] Missing or partial Supabase configuration fails closed in normal operation. APIs are locked and pages show setup instructions; synthetic local-owner access is reserved for the explicit automated-test flag. No implicit local setup bypass.
- [ ] Finish invite-only family enrollment, owner/member permissions, logout and device revocation. Disable open self-registration.
- [x] Move video/audiobook progress, bookmarks, followed authors, watchlists and playlists to account-owned Supabase tables with RLS; scope fresh device caches and pending progress to authenticated identities. Live two-device acceptance remains: see [personal data](docs/personal-data/supabase-personal-data.md).
- [ ] Test expired access-token refresh, app relaunch, idle sessions, password changes and revocation. Persist sessions securely without promising permanent login.
- [ ] Encrypt provider credentials at rest; keep keys and signed URLs out of the browser, logs and exported diagnostics. Preserve and separately back up the configuration encryption key.
- [ ] Add TorBox credential selection by signed-in user, with an explicit optional household default. Isolate provider torrent IDs, cached checks, signed links and jobs by account; do not interrupt other users when an account changes.
- [ ] Audit playback authorization, cross-user ownership, request forgery, proxy headers, URL validation, rate limits and media worker tokens before remote access.

Acceptance: two invited users have independent playlists/progress/provider accounts; direct unauthorized API calls fail; revocation stops new access; a configuration error does not silently create an owner session.

### 2. Secure, dependable family server and remote access

- [ ] Run the production web app and worker as supervised services with automatic restart and persistent data directories. Development terminals are not the long-term host.
- [ ] Start with private Tailscale connectivity and HTTPS Serve for supported family devices. Define membership/ACLs and a stable server URL. Keep database, worker port and credentials private.
- [ ] Validate cellular/remote playback, large byte ranges, HLS segments, seeks, proxy timeouts and authentication redirects.
- [ ] Measure host upload speed and transcoding capacity with multiple viewers. Set remote bitrate and concurrent job limits; avoid exhausting the host.
- [ ] If a TV cannot use the private network, evaluate a supported private-network path or, after hardening, a domain with Caddy HTTPS reverse proxy. Restrict app access to invited users. Avoid exposing development/worker ports.
- [ ] Add persistent bounded/redacted logs and useful failure diagnostics, health checks and job recovery after reboot.
- [ ] Export backups off the server, back up Supabase personal data separately from local server snapshots, preserve encryption keys, and perform a restore drill. Database-stored snapshots alone do not cover disk/server failure.

Acceptance: family member can sign in and resume from outside the LAN over HTTPS; reboot recovers services and jobs; uninvited users and worker-port requests fail; restore recovers personal organization and progress.

### 3. Retained media on local disk / NAS

- [ ] Choose an always-available storage root: attached disk or NAS share first. Establish capacity, service-account permissions and durable paths.
- [ ] Validate the existing “Keep on server” transfer flow using a small owned fixture. Download to temporary files, verify completion/size, move atomically, index and probe.
- [ ] Prefer verified available local files over TorBox. Confirm playback and seeking after the TorBox URL expires; fall back predictably when the NAS is unavailable.
- [ ] Add quotas, free-space checks, transfer retry/resume, incomplete-file cleanup and explicit eviction rules. Protect pinned media and active streams.
- [ ] Make download state and playback source clear; distinguish catalog entries from files actually available.
- [ ] Treat R2/object storage as optional later work. The existing adapter is a foundation, not a validated storage deployment; compare bandwidth/egress cost and range behavior before choosing it.

Acceptance: retain an owned movie, restart, play from storage while the TorBox source is unavailable, and recover cleanly from a failed/partial download or disconnected share.

### 4. iPhone / iPad: web app first

- [ ] Add a web app manifest, app icons, standalone display and installation guidance. Serve through the stable HTTPS origin.
- [ ] Validate Safari and installed Home Screen app separately: login/callback, close/reopen, token refresh, network switching, orientation, fullscreen, subtitles, seeking and resume.
- [ ] Test native HLS, AirPlay and Picture in Picture where supported; handle iOS fullscreen APIs and browser lifecycle differences explicitly.
- [ ] Cache only an appropriate app shell if offline UX is needed; never cache private API responses, credentials or expiring streaming URLs indiscriminately.
- [ ] Consider a native iOS app only if offline downloads, deeper AirPlay/PiP integration or platform restrictions justify the maintenance/distribution burden.

Decision: an installed Home Screen web app is the easiest starting point for family streaming. Refresh-token sessions can persist beyond the short access-token lifetime, but cleared storage, revoked sessions, browser policy and auth configuration can require login again. Long-term authentication needs real-device tests; no “never log in again” guarantee. Native app development/distribution also requires Apple tooling and a distribution plan.

### 5. TV clients

- [ ] Inventory the family's actual TV models, operating systems and external streaming devices before picking the first target.
- [ ] Prefer Android / Google TV (and assess Fire TV compatibility separately) for the first manually installed client if these devices are available.
- [ ] Build remote-first navigation: directional focus, visible focus states, Back behavior, playable cards and player controls; a web wrapper alone is insufficient.
- [ ] Implement QR/code device pairing and revocation, avoiding password/API-key entry on the TV.
- [ ] Evaluate a native playback engine against a browser shell for codec/subtitle/audio support; reuse the server API and device capability negotiation.
- [ ] Add Samsung Tizen and LG webOS packages only for devices the family owns. Their developer tooling and player APIs differ; LG Developer Mode has an expiring session and removes test apps when disabled.
- [ ] Treat Apple TV as its own tvOS client/tooling target. Confirm provisioning/distribution maintenance before committing to it.

Acceptance: installed client pairs safely, navigates with only the remote, plays/seeks/resumes representative files, and keeps authorization and watch progress aligned with web/iOS.

### 6. Playback compatibility and organization

- [ ] Use verified TorBox Pro conversion before replacing a correct cached source
  solely for device format incompatibility. Verify provider output controls first,
  preserve direct playback when supported, and bound same-file recovery before
  replacement/indexer discovery. Planned 2026-10-30 on
  `codex/torbox-transcoding-fallback`; see the
  [implementation plan](docs/archive/playback-and-acquisition/torbox-transcoding-fallback-plan.md). Planning only;
  output codec/HDR capabilities and live device acceptance remain unverified.

- [ ] Build a real-device codec matrix: H264/HEVC/AV1, HDR tone mapping, multichannel audio, external/embedded subtitles and subtitle burn-in.
- [ ] Verify hardware encoder selection and fallback in the actual worker execution path; helpers existing does not prove acceleration is active.
- [ ] Test independent simultaneous viewers, shared transcode lifetime, stopped/paused viewers, stream expiry and seek near the end of files.
- [ ] Improve next episode / next collection title flows once progress and device behavior are dependable.
- [ ] Add child-profile restrictions if needed, applied consistently to discovery, recommendations, requests and direct playback.
- [ ] Add manual collection correction/overrides if provider membership or ordering is unsuitable. Release order is the current default; in-universe chronology would be a separate choice.
- [ ] Validate optional TMDB live recommendations and required attribution before enabling it broadly. Collections remain TheTVDB-backed without that account.
- [ ] Broaden acquisition providers through the existing provider boundaries after TorBox and local storage are dependable.

### 7. Provider costs, hosted usage and cache durability

Added 2026-10-28; research and validation pending. Track the actionable work in
[TODO.md](TODO.md). These additions do not mark the earlier roadmap's deployment
or device assumptions as revalidated.

- [ ] Determine whether the proposed $3/month TorBox plan supports all required
  Novi behavior or the top plan remains necessary. Verify provider HLS/browser
  conversion, cached season packs and concurrent playback before recommending
  a subscription change.
- [ ] Verify that realistic usage by several people over 30 days fits current
  Supabase and Cloudflare free allowances. Include preview and production usage,
  shared database consumption, daily/CPU limits, measured peaks and a documented
  safety margin; distinguish projections from an observed month's evidence.
- [ ] Establish whether supported download-refresh actions can retain known-good
  TorBox sources for repeat viewing without indexer discovery. Test cache expiry
  separately from signed-link expiry and account-download retention. Document
  provider guarantees, plan dependencies, repeat-playback evidence and fallback;
  do not assume a refresh can make a provider cache permanent.

Acceptance: a documented TorBox plan recommendation backed by feature/playback
tests; a measured monthly household usage report against current allowances; and
a time-based cache-retention experiment with an evidence-based recommendation
for retaining and reusing known-good media sources. No billing change or recurring
refresh implementation is included in this research backlog.

## Recommended next work

Manual host migration is documented in [the server handoff guide](docs/operations/server-handoff.md).
An automated exporter/importer is not implemented; complete backup coverage and a
real destination-machine restore drill remain required.

1. Harden authentication and settle user/profile/TorBox ownership.
2. Supervise the server, verify backups, then enable private remote HTTPS access.
3. Test and finish retained local/NAS media playback.
4. Installable iOS web app and session/device QA.
5. One TV platform, chosen from the actual family device inventory.
6. Expand formats/providers and convenience features as real usage reveals gaps.

## Verification log

- 2026-10-12: mobile redesign production build and all 561 tests passed, with TypeScript and scoped lint. Browser checks covered 320px/390px widths, title tabs/seasons, search, playlist dialogs, Profile and desktop preservation; physical iPhone review remains.
- 2026-10-06: pause/quality fixes owner-confirmed; automated FFmpeg VOD/segment checks and browser pause tests recorded in `docs/operations/playback-debugging.md`.
- 2026-10-06: player controls/playlists build and full 517-test suite passed; desktop/mobile browser checks recorded in `docs/playback/player-and-playlists.md`.
- 2026-10-07: collection provider IDs and membership researched against TheTVDB v4. Live LOTR row displays both sequels and all three Hobbit movies; Fast & Furious, Bond, Star Trek and Wizarding World checks pass. Production build, TypeScript and all 529 automated tests pass. Mocked TMDB tests cover exact-ID mapping, filters, caching and provider fallback. See `docs/discovery/movie-discovery.md` for validation and limitations.

## Research sources

- [TheTVDB v4 API](https://thetvdb.github.io/v4-api/) — movie lists, list entities, remote ID lookup.
- [TMDB movie recommendations](https://developer.themoviedb.org/reference/movie-recommendations), [external IDs](https://developer.themoviedb.org/reference/movie-external-ids), [collections](https://developer.themoviedb.org/reference/collection-details).
- [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) — private network HTTPS serving.
- [Supabase sessions](https://supabase.com/docs/guides/auth/sessions) — token refresh, persistence and termination conditions.
- [WebKit Home Screen web apps](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) — installable web app behavior.
- [Android TV client setup](https://developer.android.com/training/tv/get-started/create), [Samsung TV SDK workflow](https://developer.samsung.com/smarttv/develop/getting-started/quick-start-guide.html), [LG Developer Mode](https://webostv.developer.lge.com/develop/getting-started/developer-mode-app).
- [Apple developer accounts](https://developer.apple.com/help/account/basics/about-your-developer-account) — development and distribution tooling.
