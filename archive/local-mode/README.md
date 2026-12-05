# Archived: local (self-hosted) Novi

Novi originally ran on the owner's own machine: a Node web server, a separate
media worker that used FFmpeg, a local SQLite database and a Windows installer.
In autumn 2026 Novi moved to a hosted Cloudflare Worker backed by Supabase, and
local mode stopped being used. This folder keeps that original code for
reference in case a local version of Novi is built again.

Nothing here is built, linted, type-checked or tested. `tsconfig.json` and
`eslint.config.mjs` exclude `archive/`, and the test runner only reads
`tests/*.test.mjs`. The code will not run as-is. See "Reusing it" below.

Archived from `main` at commit `729fce5` (2026-12-04) on branch
`local-mode-removal`. The plan and the inventory are in
[docs/archive/local-mode/local-mode-removal-2026-12-04.md](../../docs/archive/local-mode/local-mode-removal-2026-12-04.md).

## Layout

Files keep their original repository paths below this folder.

| Path | What it was |
| --- | --- |
| `services/` | The Node media worker (`media-worker.mjs`, port 3101) and its parts: FFmpeg transcode and HLS delivery (`transcode-manager`, `compatible-hls`, `hardware-acceleration`, `playback-plan`, `subtitle-stream`), the local library (`library-index`, `library-monitor`, `library-roots`, `library-path`, `local-media-match`, `file-promotion`), downloads and acquisition (`download-manager`, `demand-poller`, `source-manager`, `media-router`), LAN discovery (`mdns-advertiser`) and helpers |
| `installer/windows/` | Inno Setup installer that bundled pinned Node, FFmpeg, FFprobe and WinSW and installed the `NoviMediaServer` service |
| `scripts/start-web.mjs` | Production web start: opened the local SQLite database and passed it to the app as the `DB` binding |
| `scripts/copy-runtime-dependencies.mjs` | Copied runtime packages into the installer build |
| `scripts/migrate-server-configuration.mjs` | One-off import of encrypted settings from a local `novi.sqlite3` into Supabase |
| `tests/` | Tests for the files above. Several ran real FFmpeg |
| `package.json` | `package.json` before removal, with the `dev`, `start`, `build:standalone` and `build:windows` scripts and the `concurrently` dependency |
| `next.config.ts` | Before removal, with the `NOVI_STANDALONE` output switch used by the installer |
| `README.original.md` | The repository README before removal: source install, first-run setup, Windows installer, backups and troubleshooting |
| `app/api/v1/library/` | Local library API: assets and their range streams, status per title, folder layout, keep-on-disk retention, worker health |
| `app/api/v1/downloads/` | Download exports converted to MP4 by the worker, with one-time tickets (`[id]/handoff`, `[id]/file`) |
| `app/api/v1/playback/assets/`, `playback/torbox/` | Compatible HLS from the worker for local assets and for TorBox files ("Novi routing") |
| `app/api/v1/acquisition/tick`, `acquisition/requests`, `internal/tasks`, `internal/network` | Worker-token endpoints: queue tick, library import progress, task tick, LAN discovery settings |
| `app/api/v1/audiobooks/acquisition`, `app/listen/` | Audiobook requests and the chapter-aware audiobook player |
| `app/api/v1/admin/playback/transcodes` | Admin list of FFmpeg transcode jobs |
| `app/watch/local/`, `app/downloads/[id]/save` | Local asset watch page and the MP4 export save page |
| `app/library-status.tsx`, `app/retention-controls.tsx`, `app/settings/library-settings.tsx` | Title-page library status, keep-on-disk controls, Settings → Folders & naming |
| `modules/library/discovery.ts`, `layout.ts`, `settings.ts` | Finding existing files on disk, folder and file naming templates, library settings (staging path, keep default, import concurrency) |
| `modules/audiobooks/acquisition.ts` | Audiobook requests: TorBox search, multi-file import into the library, queue tick |
| `modules/backups/`, `app/api/v1/admin/backups/` | Config Backups: checksum-verified snapshots of server configuration and local catalog records, with verify and restore. Hosted Novi relies on Supabase's own backups instead |
| `app/api/v1/admin/network/`, `app/settings/network-settings.tsx` | Settings → Network & connections: LAN addresses, public URL and mDNS discovery for the local server |
| `modules/media-items/backfill.ts` | Projected local library assets (`media_assets`, `media_files`) into catalog items and media sources, with a consistency check; ran as the `architecture.canonical-*` tasks |
| `scripts/seed-source-catalog.mjs`, `seed-cloud-sources.mjs` | One-off imports of the local SQLite catalog and media sources into Supabase, used when the hosted catalog first moved there |
| `app/api/v1/playback/sessions/[id]/{hls,master.m3u8,stream,token}`, `modules/playback/{delivery,planner,worker-plan,transcode-repository,tokens,stream-selection,hls-codecs,hls-response,artifact-diagnostics,resume-compatibility,stop-href}.ts`, `modules/library/playback-compatibility.ts` | Novi delivery: the playback planner (Direct Play, remux, audio or video conversion), signed session tokens, the stream proxy and HLS playlists served from the media worker, transcode job tracking and the Apple remux check |
| `modules/torbox/playback-settings.ts`, `app/api/v1/admin/torbox/settings/`, `app/settings/torbox-playback-settings.tsx` | The TorBox "stream directly" switch that let a local server route TorBox files through Novi instead |
| `modules/playback/local-runtime-resources.ts` | Worker source handles and transcode IDs that local SQLite kept alongside Supabase playback sessions |
| `modules/acquisition/{children,queue,season-files}.ts`, `modules/audiobooks/matching.ts`, `modules/downloads/ticket.ts`, `app/downloads/save-link.tsx` | Helpers for library imports (season roll-up, the local acquisition queue backoff, season file selection), audiobook download matching, one-time download tickets and the MP4 save link. Nothing in the app used them once the worker routes were archived |
| `modules/library/retention.ts`, `scripts/seed-cloud-search-profiles.mjs` | Keep-on-disk retention policies (title and season "keep on server" rules for the local library) and the one-off import of local search profiles into Supabase |
| `modules/tasks/default-executors.ts`, `modules/tasks/wake.ts`, `modules/events/outbox-repository.ts`, `modules/acquisition/cloud-queue.ts` | The local task executors (metadata refresh, lease recovery, the `maintenance.run-due` trigger), wake-up hints to the media worker, the SQLite event outbox and the library acquisition queue with its lease |
| `modules/library/{client,config,manifest}.ts`, `modules/media-sources/{local,r2}-provider.ts`, `app/api/v1/admin/system/metrics/` | The web app's client for the media worker and its configuration, the local library module manifest, the local-file and R2 media source providers, and the admin metrics endpoint that read counts from the local database |
| `modules/persistence.ts`, `services/local-d1.mjs`, `services/media-probe.mjs`, `services/ffmpeg-planner.mjs` | The local SQLite schema (with its column-adding migrations) and the `node:sqlite` driver that stood in for Cloudflare D1, plus the media worker's FFprobe wrapper and FFmpeg argument planner |
| `patches/` | One patch per removal step for shared files that stayed in the app. Each patch shows exactly what was removed from those files, with context. Apply in reverse (`git apply -R`) on the matching commit to see the original |

The last removal step adds the local SQLite schema and driver (`persistence.ts`,
`services/local-d1.mjs`) and the leftover unused `database` parameters.

## How the parts fitted together

- `npm run dev` / `npm start` ran two processes: the web app (port 3000) and the
  media worker (loopback port 3101), sharing `NOVI_MEDIA_WORKER_TOKEN`.
- The web app reached the worker through `modules/library/client.ts`
  (`NOVI_MEDIA_WORKER_URL`). The worker called back into the web app for queue
  ticks (`/api/v1/acquisition/tick`) and LAN discovery settings.
- Data lived in `.novi/novi.sqlite3` (`services/local-d1.mjs`, schema in
  `modules/persistence.ts`). Each of the nine stores (`NOVI_*_STORE`) defaulted
  to `local` (SQLite). Hosted mode sets them all to `supabase`.
- Sign-in and newer features (My Content, saved versions, curated links, TV
  pairing, playlists, watchlist) already needed Supabase, even in local mode.

## Reusing it

A future local Novi would most likely be the hosted app plus a media worker
add-on that stores its state in Supabase, rather than this SQLite design. Useful
starting points:

- the FFmpeg planning and HLS pipeline (`services/transcode-manager.mjs`,
  `compatible-hls.mjs`, `hardware-acceleration.mjs`, the archived
  `ffmpeg-planner` and `playback-plan` tests);
- the library scanner and file promotion (`library-index`, `library-monitor`,
  `file-promotion`);
- the Windows service packaging (`installer/windows/`).

Expect to re-check imports: archived files import app modules by their
original relative paths, and some of those modules have changed or been
archived since.
