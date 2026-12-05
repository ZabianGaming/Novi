# Removing local mode — inventory, 2026-12-04

The owner no longer runs Novi on their own hardware and may split that
functionality out later. This document lists everything that exists only for
local mode, what removing it would cost, and the order that keeps the hosted
app safe. Nothing has been removed yet.

## What local mode is

`NOVI_DEPLOYMENT_MODE` is `local` unless it is set to `cloud`
(`modules/deployment/profile.ts`). The hosted Workers `novi` and
`novi-cloud-preview` are built with `cloud`, and `assertCloudOperationalStores`
forces all nine stores to Supabase. The hosted Worker has no D1 or R2 binding
(`cloud/wrangler.json`), so `getRuntimeBindings().DB` and `.MEDIA` are always
empty there.

Local mode adds:

- the Node media worker (`services/`), which runs FFmpeg and FFprobe, the library
  folders, the download manager, mDNS and the acquisition poller;
- a local SQLite database (`services/local-d1.mjs`, schema in
  `modules/persistence.ts`), plus a local implementation of each of the nine
  stores;
- the Windows installer and the `npm run dev` / `npm start` scripts.

The hosted app already hides or refuses these features through
`requireLocalCapability`, `deploymentCapabilities()` and missing-DB checks.

## The main risk: the tests run the local path

Production uses Supabase, but much of the suite runs the SQLite path:

- 41 test files create a local SQLite database through `createLocalD1`.
- 12 source files switch to SQLite when `NOVI_AUTH_DISABLED_FOR_TESTS` is set
  (`testMode`): playlists, watchlist, playback progress, continue watching,
  audiobook progress and the account streaming profile.
- Tests that import the built Worker run it in local mode.

So for those features, the tests check code that production never runs. Some
Supabase paths are covered separately with PGlite (for example `cloud-catalog`).
Others, such as playlists and watchlist, may have no test against the code
production runs. Deleting the SQLite path without first moving those tests to
PGlite would lose coverage.

## Tier 1 — whole files that only local mode uses (low risk)

| Area | Files | Notes |
| --- | --- | --- |
| Media worker | `services/*.mjs` except `private-host.mjs` (22 files) | Move `private-host.mjs` into `modules/network/`, since the hosted SSRF guard imports it |
| Windows installer | `installer/windows/` (10 files), `npm run build:windows` | |
| Local start scripts | `scripts/start-web.mjs`, `copy-runtime-dependencies.mjs`, `migrate-server-configuration.mjs`; npm `dev`, `dev:media`, `dev:web`, `start`, `start:media`, `start:web`, `build:standalone`; the `concurrently` dependency | See "Local development" below |
| Local library | `modules/library/*` (client, config, discovery, layout, settings, retention with `resolveRetention`, playback-compatibility, quality, manifest) | `quality.ts` and `layout.ts` need a check for hosted callers first |
| Worker-only routes | `acquisition/tick`, `internal/network/discovery`, `library/assets`, `library/assets/[assetId]`, `library/assets/[assetId]/stream`, `library/health`, `library/layout`, `library/status`, `library/retention`, `playback/assets/**`, `playback/torbox/**` (compatible HLS), `downloads` and `downloads/[id]/**` (worker exports), `audiobooks/acquisition`, `admin/playback/transcodes` | `downloads/direct`, `acquisition/torbox/downloads`, `library/airlock` and `library/saved-versions` are hosted features and stay |
| Local UI | `app/library-status.tsx`, `app/retention-controls.tsx`, `app/listen/` (audiobook player), the local-only Settings panes (`localSettingsPanes`), the export branch of `app/downloads/*` | |
| Media providers | `modules/media-sources/local-provider.ts`, `r2-provider.ts` | There is no R2 binding in hosted mode |
| Local-only tests | `local-d1`, `local-discovery`, `local-media-match`, `local-playback-compatibility`, `library-index`, `library-roots`, `media-worker-library`, `media-worker-playback`, `media-worker-tick`, `media-worker-v2`, `media-worker-v2-playback`, `mdns-advertiser`, `demand-poller`, `download-worker`, `file-promotion`, `subtitle-stream`, `playback-plan`, `platform-paths`, `persistence-migrations`, `retention-policy` | Plus the local cases inside larger files |
| CI | The FFmpeg install steps | No test would need FFmpeg any more |
| Docs | Source-install and Windows sections of `README.md`, `installer/windows/README.md`, local sections of module READMEs | Archive rather than delete |

## Tier 2 — local branches inside shared files (medium risk)

121 files read the local database, usually through a branch such as
`if (!database && !cloudPlaybackEnabled())` or `deploymentMode() === "cloud"`.
For each one: delete the local branch, make the Supabase path the only path,
and drop the mode check. Examples:

- the nine `NOVI_*_STORE` switches, their local implementations, and the
  runtime-configuration code that reads them;
- `D1PlaybackSessionRepository`, `D1TranscodeRepository` and the other `D1*`
  classes (some already pass calls to Supabase when `database` is null);
- `testMode` branches in the 12 files above;
- `deploymentCapabilities()`, `requireLocalCapability`,
  `UnsupportedCloudFeatureError` and the `DeploymentCapabilities` React
  context, once nothing reads them. At that point `localMedia`, `noviDelivery`
  and `localMaintenance` are always false;
- the session-based HLS routes (`playback/sessions/[id]/master.m3u8`,
  `hls/**`, `stream`) and the "Novi routing" option in TorBox playback
  settings. That option is already disabled in hosted mode.

The playback session routes, device registration, `system/ping` (the webOS
launcher calls it on the hosted origin) and the connection settings still work
in hosted mode. Only their local branches go.

## Features that disappear (already unavailable in hosted mode)

- Local library playback and the compatible-HLS fallback (FFmpeg).
- Novi routing for TorBox files. TorBox's own conversion (`createstream`, Pro
  plan) remains the hosted path.
- Audiobook playback. The hosted Books area keeps discovery, follows and
  progress, and already tells the viewer that playback "requires a local Novi
  server". Removing local mode makes that permanent unless audiobook playback
  is rebuilt on TorBox.
- Per-title retention (keep on disk) and the library folder layout. The hosted
  saved-version retention in `modules/retention/` is separate and stays.
- LAN discovery (mDNS), and download exports converted to MP4.

## Kept

- `Curator/` is the owner's desktop curation tool. It does not import local mode.
- webOS and Tizen apps target the hosted origins.
- `scripts/retention-recovery.mjs` works against Supabase. `seed-source-catalog.mjs`
  opened a local SQLite file and was archived in Part 3e.

## Local development

`npm run dev` runs in local mode against a local SQLite database. Without local
mode there is no local database. Preview and production share one Supabase
project, so a dev server in cloud mode would write to the live data. Today the
routine already tests on preview, so this is acceptable. A future offline dev
setup would need a separate Supabase project or a local Supabase.

## Archive instead of delete

The owner decided (2026-12-04) that removed local-mode code moves to a
top-level `archive/local-mode/` folder rather than relying on Git history
alone. The folder can later be zipped and set aside.

- Keep the original paths inside it (`archive/local-mode/services/…`,
  `archive/local-mode/app/api/v1/library/…`, `archive/local-mode/tests/…`).
- Whole files (Tier 1) move there unchanged.
- Shared files that stay in the app: each removal step saves a patch in
  `archive/local-mode/patches/` with exactly the lines removed, plus context.
  Full copies of mostly-hosted files would duplicate hosted code and go stale.
- `archive/local-mode/README.md` records the source commit, what each part
  did, what it depended on (Supabase tables, the local SQLite schema) and why
  it does not run as-is.
- Archive only code from the original local Novi. Dead code from hosted-era
  features is deleted as usual.
- Exclude `archive/` from `tsc`, ESLint, the test glob and the builds, so the
  archived code costs nothing in CI.

## Progress

- 2026-12-04, part 1 (branch `local-mode-removal`): archived the media worker
  (`services/` except `local-d1`, `private-host`, `ffmpeg-planner` and
  `media-probe`, which hosted-feature tests still import), the Windows
  installer, `start-web` and `copy-runtime-dependencies`, 17 local-only test
  files, the local npm scripts and the CI FFmpeg steps. 1,707 tests pass.
  Tests that cover hosted features move to Supabase together with the store
  they test (step 3), so they are not reworked twice.
- Part 2a: archived the local-only routes (library, worker downloads, compatible
  HLS, worker ticks, audiobook acquisition, transcode list), the `/listen`,
  `/watch/local` and download save pages, the title-page library status and
  keep-on-disk controls, and Settings → Folders & naming. Books shows that
  playback is unavailable; Downloads keeps only direct TorBox links. 32 local
  tests archived or removed.
- Part 2b: removed the local library paths from `modules/acquisition/service.ts`
  (local file lookup in Watch Now, library requests and imports, keep-on-disk
  queueing, the worker tick) and the unused `local` Watch Now phase; archived
  `modules/library/discovery`, `layout`, `settings` and
  `modules/audiobooks/acquisition`. 1,656 tests pass.
- Part 3a: archived Config Backups (routes, service, both stores, the backup
  task and the `NOVI_BACKUP_STORE` switch) and Settings → Network & connections.
  Both were blocked or hidden in the hosted app; hosted relies on Supabase
  backups. 1,640 tests pass.
- Part 3b: added `tests/fixtures/supabase.mjs`, a Supabase stand-in that applies
  every migration to PGlite and answers supabase-js through a PostgREST-compatible
  handler (filters, embeds, upserts, counts, RPC, `auth/v1/user`) with real
  row-level security. Playlists, watchlist, playback progress, Continue Watching
  and audiobook follows/progress/bookmarks now always use Supabase; test mode
  keeps its sign-in bypass but acts as a fixed UUID test account through the
  fixture (`NOVI_TEST_SUPABASE_TOKEN`). Eight tests moved from SQLite to the
  production Supabase path. 1,645 tests pass.
- Part 3c: server configuration is Supabase-only (`NOVI_CONFIGURATION_STORE`
  removed). Without a Supabase connection (tests only; hosted refuses to start
  without one) there are no saved settings and writes fail cleanly. Connection
  settings report no LAN addresses or discovery; household plays read only the
  Supabase RPC. Archived `scripts/migrate-server-configuration.mjs`, the one-off
  SQLite-to-Supabase settings import. 1,641 tests pass.
- Part 3d: activity and diagnostics are Supabase-only (`NOVI_ACTIVITY_STORE`
  removed); error reports use Supabase or nothing. Added
  `modules/deployment/server-store.ts` (`serverStoreConfigured`) as the one
  "is Supabase connected" check, and the ESLint `^_` convention for parameters
  kept only for existing callers until the final sweep. 1,637 tests pass.
- Part 3e: the catalog, media sources and saved versions are Supabase-only
  (`NOVI_CATALOG_STORE` and `NOVI_SOURCE_STORE` removed), including metadata
  provenance and the version success evidence. Removed the local FK placeholder
  rows that let SQLite playback sessions reference cloud sources. Archived the
  legacy asset backfill (`architecture.canonical-*` tasks), audiobook chapter
  registration and the one-off `seed-source-catalog` and `seed-cloud-sources`
  imports. Skip Intro lookups gate on `serverStoreConfigured()`. The Supabase
  fixture now passes JSON `null` RPC arguments as SQL `NULL`, as PostgREST does.
  1,629 tests pass.
- Part 3f: removed Novi delivery, the relay and conversion path that hosted
  already refused. Playback always streams directly from TorBox: the playback
  planner, session tokens, stream proxy, session HLS routes, transcode tracking,
  the TorBox "stream directly" setting, Settings → Playback & transcoding, the
  player's "Try streaming through Novi" fallback, local `/watch/local` targets
  and the worker probes in Watch Now are archived. Subtitles never extract
  embedded tracks and cache only in Supabase. The `noviDelivery` capability is
  gone. The health check keeps its settings read through the playback settings.
  1,570 tests pass.
- Part 3g: playback sessions and devices are Supabase-only
  (`NOVI_PLAYBACK_STORE` removed). Routes answer 503 only when no server store is
  configured (tests). The durable metrics read session and device counts from
  Supabase and drop `transcodes_active`. 1,570 tests pass.
- Part 4a (final cleanup): archived the modules that were already unused
  (`app/downloads/save-link.tsx`, `modules/downloads/ticket.ts`,
  `modules/audiobooks/matching.ts`, `modules/acquisition/{children,queue,season-files}.ts`)
  with their tests, removed `r2SubtitleCache` (its shared cache helpers are now
  tested with an in-memory store) and the stale playback route test stubs.
- Part 3h: search profiles, indexer settings and the indexer search cache are
  Supabase-only (`NOVI_POLICY_STORE` removed); every direct
  `NOVI_POLICY_STORE === "supabase"` check is now `serverStoreConfigured()`.
  Without a server store (tests) the built-in profiles, native indexer defaults
  and deployment JSON indexers apply and changes fail with 503. Archived
  `modules/library/retention.ts` (keep-on-disk policies, only read by dead
  readiness code), the dead acquisition tick readiness and task monitoring
  checks, and `scripts/seed-cloud-search-profiles.mjs`. The streaming preference
  integration test now sends every Supabase data call to the fixture. 1,534 tests pass.
- Part 3i: jobs, events and the task framework are Supabase-only
  (`NOVI_JOB_STORE`, `NOVI_EVENT_STORE`, `CLOUD_OPERATIONAL_STORES` and
  `assertCloudOperationalStores` removed). `DEFAULT_TASKS` holds the three hosted
  tasks; the admin task routes use `createCloudTaskExecutors`. Archived
  `default-executors`, `wake.ts`, the SQLite outbox repository and the library
  acquisition queue (`cloud-queue.ts`, whose lease no hosted path took). Removed
  the local maintenance tick check and continuation flag. Note: resume expiry
  (`modules/retention/resume-expiry.ts`, via `runRetentionMaintenance`) only ran
  from the archived local `activity.prune`; hosted never schedules it. Its code
  stays for a hosted decision. 1,517 tests pass.
- Part 4b: removed the mode switch. `deploymentMode()` is replaced by
  `hostedDeployment()` (true when `NOVI_DEPLOYMENT_ENVIRONMENT` is preview or
  production), used only for the test sign-in bypass, request limits and the
  Worker identity check. Every former cloud branch is now the only path (search
  limits, TorBox listing reuse, direct renewal RPC, public-only indexers,
  TorBox-only sources, maintenance availability). `cloudRequestGuard`,
  `requireLocalCapability` and the `localMedia`/`localMaintenance` capabilities
  are gone; `deploymentCapabilities()` reports only `taskMaintenance`. Archived
  `modules/library/{client,config,manifest}`, the local and R2 source providers,
  the admin metrics route and the worker startup retry test; the Logs pane drops
  the transcode and metrics feeds. Unused `.env.example` worker variables removed.
  1,512 tests pass.
- Part 4c (last step): archived `modules/persistence.ts` and
  `services/local-d1.mjs` (the SQLite schema and driver) with their two tests,
  plus `services/media-probe.mjs` and `services/ffmpeg-planner.mjs`, which only
  the media worker used. Removed `modules/runtime.ts`, the Worker's `DB`/`MEDIA`
  binding hand-off and the D1/R2 bindings in the development build config. The
  unused database argument is gone from about 50 functions and constructors; the
  `D1*Repository` classes are now `Supabase*Repository`. Continue Watching and
  the TV play target no longer look for episodes stored on a local disk. The
  Playback quality and Settings module manifests check `serverStoreConfigured()`
  (they had read the removed binding and reported "degraded").
- Still open, on its own branch: run resume-position expiry from hosted
  maintenance (see [future improvements](../../planning/future-improvements.md)).

## Suggested order

1. **Move tests to the production path.** For each `testMode` and
   `createLocalD1` test that covers a hosted feature, test the Supabase path
   through the PGlite fixture (`tests/fixtures/pglite.mjs`). Tests that cover
   only local behaviour are deleted in step 2.
2. **Tier 1 deletions** with their tests and the CI FFmpeg steps. Small,
   mostly mechanical.
3. **Tier 2 branch removal**, one store at a time, each a separate commit
   with the full suite green.
4. **Remove the mode switch** (`NOVI_DEPLOYMENT_MODE`, capabilities context),
   the `local` values of the store variables, and update the docs.

Steps 2–4 change no hosted behaviour. Each removed branch was unreachable in
hosted mode. Preview smoke checks after every step confirm this.
