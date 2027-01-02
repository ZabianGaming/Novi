# Novi documentation

Current documents are grouped by area. Finished plans, one-off rollouts,
investigations and superseded designs live under [`archive/`](#archive); they are
kept for reference and may describe code that has since changed.

Only main, continuously updated documents live directly in `docs/`. Put anything
else in the matching folder, and add a line here for each new document.
Move a document to `archive/` once it only records history.

| Folder | What it holds |
|---|---|
| [`operations/`](#operations) | Runbooks: releasing, deploying, maintaining and moving a server |
| [`tv/`](#tv) | The TV client and the LG webOS and Samsung Tizen apps |
| [`playback/`](#playback) | Delivery, streaming profiles, downloads and the offline player |
| [`discovery/`](#discovery) | Catalog search, related titles, cards and home artwork |
| [`personal-data/`](#personal-data) | Account data, viewing history, watch time, resume and retention |
| [`planning/`](#planning) | Open follow-ups and the current audit |
| [`archive/`](#archive) | Historical records, grouped by topic |

## Main documents

- [Changelog](CHANGELOG.md) — what changed; updated with every completed request.
- [Family media roadmap](MASTER_GOALS.md) — goals, priorities and verified status.
- [TODO](TODO.md) — open research, playback and Samsung TV items.

## Operations

- [Local Cloudflare releases](operations/manual-cloud-releases.md) — the routine for preview and production deploys.
- [Cloud deployment](operations/cloud-deployment.md) — hosted Worker configuration and deployment.
- [Cloud maintenance](operations/cloud-maintenance.md) — the hosted operational sweep (sessions, events), disabled by default.
- [Scheduled maintenance](operations/scheduled-maintenance.md) — **the required framework for all scheduled housekeeping**: policy, 3–6 AM Eastern window, Run now, and adding a task ([ADR 0002](../architecture/decisions/0002-scheduled-maintenance.md)).
- [Preview using the existing Supabase project](operations/shared-project-preview.md) — how preview shares production's Supabase project.
- [Moving Novi to another server](operations/server-handoff.md) — moving a local server to new hardware.
- [Playback debugging](operations/playback-debugging.md) — diagnosing playback failures.
- [TV playback errors from Workers limits (2026-11-23)](operations/acquisition-subrequest-limit-2026-11-23.md) — why cold acquisitions hit the 50-subrequest cap, and the prevention plan.
- [Error logging](operations/error-logging.md) — which failures are recorded, how noise is limited, and where reports are kept.
- [Indexer search caching](operations/indexer-search-caching.md) — shared candidates, provider cooldowns, refresh and cache migration.
- [Local torrent curation](operations/local-torrent-curation.md) — the curation desktop tool and its workflow.

## TV

- [Dedicated hosted TV interface](tv/tv-interface.md) — the shared standalone TV client.
- [Novi TV manual acceptance checklist](tv/tv-manual-test-checklist.md) — hands-on TV checks before release.
- [LG webOS app](tv/lg-webos-app.md) — building and installing the webOS app.
- [Standalone webOS updates](tv/webos-updates.md) — how the webOS client updates itself.
- [LG webOS browser compatibility](tv/lg-browser-compatibility.md) — supported webOS browser features.
- [Samsung Tizen app](tv/samsung-tizen-app.md) — building and installing the Tizen app.

## Playback

- [Direct TorBox playback](playback/torbox-direct-connect.md) — playing straight from TorBox's CDN.
- [TorBox acquisition priority](playback/torbox-cache-priority.md) — how Watch Now picks cached releases.
- [Conservative format selection](playback/conservative-direct-playback.md) — browser-verified direct playback.
- [Account streaming profiles](playback/streaming-profiles.md) — per-account quality and delivery preferences.
- [Player controls and playlists](playback/player-and-playlists.md) — the web player and playlists.
- [Skip Intro and Next Episode research](playback/episode-markers-research.md) — exact-file markers, community data, and credits detection for issue #30.
- [Skip Intro and Next Episode implementation plan](playback/episode-markers-plan.md) — pilot scope, player behavior, and acceptance checks for issue #30.
- [Downloading videos to Files](playback/device-downloads.md) — prepared downloads for offline viewing.
- [Offline Files player](playback/offline-player.md) — the offline player and its service worker.

## Discovery

- [Movie collections and related discovery](discovery/movie-discovery.md) — related titles and collections.
- [Catalog search optimization](discovery/search-optimization.md) — search ranking and paging.
- [Card actions](discovery/card-actions.md) — quick actions on catalog cards.
- [Home artwork device cache](discovery/home-artwork-cache.md) — caching home artwork on the device.

## Personal data

The R01-R25 retention and history programme. Start with the checklist; the rest
describe each delivered part.

- [Data retention and viewing history](personal-data/data-retention-and-viewing-history.md) — the R01-R25 checklist and owner decisions.
- [Supabase personal data](personal-data/supabase-personal-data.md) — what account data lives in Supabase.
- [Viewing policy decisions](personal-data/viewing-policy-decisions.md) — what counts as watched (R04).
- [Retention preview](personal-data/retention-preview.md) — retention inventory and previews (R05-R10).
- [Durable viewing history](personal-data/durable-viewing-history.md) — the viewing-history outbox (R11-R13).
- [Measured watch time](personal-data/measured-watch-time.md) — measured watch-time intervals (R14-R17).
- [Resume preferences and expiry](personal-data/resume-expiry.md) — resume fences and expiry (R18-R21).
- [Watch statistics](personal-data/watch-statistics.md) — the statistics page (R25).

## Planning

- [Saved media versions](planning/saved-media-versions.md) — issue #27 design, initial manual manager, migration and remaining phases.
- [Saved versions overhaul](planning/saved-versions-overhaul-design.md) — one popup per title, shared link rules for Novi and the Curator, with a [clickable mockup](planning/saved-versions-overhaul-mockup.html) and [build plan](planning/saved-versions-overhaul-plan.md).
- [Movie edition discovery](planning/movie-edition-discovery.md) — manual edition/source precedence and deferred metadata-provider research.
- [Future improvements](planning/future-improvements.md) — deferred work and known issues to revisit.
- [My Content design](planning/my-content-design.md) — AirLock personal videos and collections (issue #22).
- [My Content phase 1 plan](planning/my-content-phase-1-plan.md) — task-by-task implementation plan for the My Content tab.
- [My Content phase 2 plan](planning/my-content-phase-2-plan.md) — collections: migration, admin routes, desktop editor and TV rows.
- [My Content artwork design](planning/my-content-artwork-design.md) — video thumbnails, collection pages, posters and wallpapers.
- [My Content artwork plan](planning/my-content-artwork-plan.md) — task-by-task plan for thumbnails, artwork uploads and collection pages.
- [My Content YouTube import plan](planning/my-content-youtube-import-plan.md) — desktop batch imports, optional AirLock storage and YouTube thumbnails (issue #40).
- [Magnet link priority](planning/magnet-link-priority.md) — issue #38: why single episodes beat packs, and the agreed background pack design.
- [Test suite triage](planning/test-suite-triage-2026-12-03.md) — where CI test time goes and which tests to speed up, merge or retire.

## Archive

### Code audits

- [Code audit and remediation plan (2026-11-13)](archive/code-audits/code-audit-2026-11-13.md) — the first full audit; its work packages are done.
- [Code audit (2026-11-20)](archive/code-audits/code-audit-2026-11-20.md) — review of the five feature merges after it; all findings fixed or kept by owner decision.

### TV

- [TV UI overhaul plan](archive/tv/tv-ui-overhaul-plan.md) — the completed TV overhaul checklist.
- [TV UI Phase 6 engineering acceptance](archive/tv/tv-phase6-engineering.md)
- [TV QR sign-in implementation](archive/tv/tv-qr-login-plan.md)
- [Progressive TV startup](archive/tv/tv-progressive-startup.md) — retired React TV loading; the standalone client replaced it.

### UI

- [UI cleanup (2026-11-30)](archive/ui/ui-cleanup-2026-11-30.md) — issues #29, #35, #36, the web and TV player redesign, and Home Screen icons.

### Retention rollout

Records of the R22-R24 release, rollout and verification, with the SQL that ran.
Two tests read `retention-r23-enable.sql` and `resume-recovery-export.sql`.

- [Retention audit and operational decisions (R01-R03)](archive/retention/retention-audit-and-decisions.md)
- [Retention implementation plan](archive/retention/retention-implementation-plan.md)
- [R22 release review — 2026-10-18](archive/retention/retention-release-review-2026-10-18.md) · [SQL](archive/retention/retention-release-review.sql)
- [R23 retention rollout — 2026-10-18](archive/retention/retention-r23-rollout-2026-10-18.md) · [SQL](archive/retention/retention-r23-enable.sql)
- [R24 post-rollout verification — 2026-10-18](archive/retention/retention-r24-verification-2026-10-18.md) · [SQL](archive/retention/retention-r24-verification.sql)
- [Retention recovery and impact review — 2026-10-19](archive/retention/retention-recovery-impact-2026-10-19.md) · [resume export SQL](archive/retention/resume-recovery-export.sql)
- [One-time test polling cleanup — 2026-10-18](archive/retention/test-polling-cleanup-2026-10-18.md)
- [Manual legacy polling purge — 2026-10-19](archive/retention/legacy-polling-purge-2026-10-19.md)

### Local storage

- [Remaining local data audit](archive/local-storage/local-storage-audit.md)
- [Local test-data cleanup](archive/local-storage/local-storage-cleanup.md)

### Local mode removal

- [Local mode removal (2026-12-04)](archive/local-mode/local-mode-removal-2026-12-04.md) — inventory of the self-hosted code and the record of each removal step; the code itself is in `archive/local-mode/`.

### Cloud migration

- [Cloud migration](archive/cloud-migration/cloud-migration.md) — the migration branch log.
- [D1 removal / Novi Cloud](archive/cloud-migration/d1-removal-plan.md)
- [Phase 4 — provider and direct-link readiness](archive/cloud-migration/cloud-readiness-phase4.md)
- [Hosted Cloudflare connectivity — 2026-10-26](archive/cloud-migration/cloud-connectivity-2026-10-26.md)
- [Hosted free-tier usage check — 2026-10-27](archive/cloud-migration/cloud-usage-2026-10-27.md)
- [GitHub deployment workflow retired](archive/cloud-migration/github-releases.md)
- [Vercel reassessment — 2026-10-19](archive/cloud-migration/vercel-readiness-2026-10-19.md)

### Playback and acquisition

- [Preview playback failures (2026-11-26)](archive/playback-and-acquisition/preview-playback-2026-11-26.md) — indexer cooldown and TorBox link creation failures.
- [TorBox conversion before source replacement](archive/playback-and-acquisition/torbox-transcoding-fallback-plan.md)
- [Prepared sources and recovery](archive/playback-and-acquisition/source-preparation-next-phase.md)
- [Windows picture jitter — 2026-10-19](archive/playback-and-acquisition/playback-jitter-investigation.md)
- [Indexer and acquisition review — 2026-10-28](archive/playback-and-acquisition/indexer-search-review.md)

### Settings

- [Settings cleanup](archive/settings/settings-cleanup.md) — the 2026-10-15 settings redesign.

### Architecture (2026-08)

- [Canonical media architecture upgrade](archive/architecture-2026-08/JELLYFIN-ARCHITECTURE-UPGRADE.md) — the August cutover record.
- [Plans](archive/architecture-2026-08/plans) and [design specs](archive/architecture-2026-08/specs) from that work.
