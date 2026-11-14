# Novi documentation

An index of `docs/`. Operational guides come first, then feature designs, then
open follow-ups, then dated records kept for reference. New documents should
be added to the matching section.

## Operate

- [Local Cloudflare releases](manual-cloud-releases.md) — the routine for preview and production deploys.
- [Cloud deployment](cloud-deployment.md) — hosted Worker configuration and deployment.
- [Cloud maintenance](cloud-maintenance.md) — scheduled maintenance and cleanup jobs.
- [Preview using the existing Supabase project](shared-project-preview.md) — how preview shares production's Supabase project.
- [Moving Novi to another server](server-handoff.md) — moving a local server to new hardware.
- [Playback debugging](playback-debugging.md) — diagnosing playback failures.
- [LG webOS app](lg-webos-app.md) — building and installing the webOS app.
- [Standalone webOS updates](webos-updates.md) — how the webOS client updates itself.
- [LG webOS browser compatibility](lg-browser-compatibility.md) — supported webOS browser features.
- [Samsung Tizen app](samsung-tizen-app.md) — building and installing the Tizen app.
- [Novi TV manual acceptance checklist](tv-manual-test-checklist.md) — hands-on TV checks before release.
- [Local torrent curation](local-torrent-curation.md) — the curation desktop tool and its workflow.

## Design

- [Novi canonical media architecture upgrade](JELLYFIN-ARCHITECTURE-UPGRADE.md) — the media item, source and session model.
- [Dedicated hosted TV interface](tv-interface.md) — the shared standalone TV client.
- [Progressive TV startup](tv-progressive-startup.md) — how the TV home screen loads.
- [Account streaming profiles](streaming-profiles.md) — per-account quality and delivery preferences.
- [Direct TorBox playback](torbox-direct-connect.md) — playing straight from TorBox's CDN.
- [TorBox acquisition priority](torbox-cache-priority.md) — how Watch Now picks cached releases.
- [Conservative format selection](conservative-direct-playback.md) — browser-verified direct playback.
- [Movie collections and related discovery](movie-discovery.md) — related titles and collections.
- [Catalog search optimization](search-optimization.md) — search ranking and paging.
- [Card actions](card-actions.md) — quick actions on catalog cards.
- [Player controls and playlists](player-and-playlists.md) — the web player and playlists.
- [Home artwork device cache](home-artwork-cache.md) — caching home artwork on the device.
- [Downloading videos to Files](device-downloads.md) — prepared downloads for offline viewing.
- [Offline Files player](offline-player.md) — the offline player and its service worker.
- [Supabase personal data](supabase-personal-data.md) — what account data lives in Supabase.
- [Data retention and viewing history](data-retention-and-viewing-history.md) — retention rules for media and history.
- [Durable viewing history](durable-viewing-history.md) — the viewing-history outbox (R11-R13).
- [Measured watch time](measured-watch-time.md) — measured watch-time intervals (R14-R17).
- [Resume preferences and expiry](resume-expiry.md) — resume fences and expiry (R18-R21).
- [Watch statistics](watch-statistics.md) — the statistics page (R25).
- [Viewing policy decisions](viewing-policy-decisions.md) — what counts as watched (R04).
- [Retention preview](retention-preview.md) — preview-only retention execution (R05-R10).

## Plans and follow-ups

- [Future improvements](future-improvements.md) — deferred work and known issues to revisit.
- [Code audit and remediation plan](code-audit-2026-11-13.md) — the 2026-11-13 audit and its work packages.
- [Settings cleanup](settings-cleanup.md) — remaining settings decisions.

## History

Dated investigations, rollouts, reviews and completed plans. Kept for reference;
they may describe code that has since changed.

- [Hosted Cloudflare connectivity — 2026-10-26](cloud-connectivity-2026-10-26.md)
- [Hosted free-tier usage check — 2026-10-27](cloud-usage-2026-10-27.md)
- [Cloud migration](cloud-migration.md)
- [Phase 4 — provider and direct-link readiness](cloud-readiness-phase4.md)
- [D1 removal / Novi Cloud](d1-removal-plan.md)
- [GitHub deployment workflow retired](github-releases.md)
- [Indexer and acquisition review — 2026-10-28](indexer-search-review.md)
- [Manual legacy polling purge — 2026-10-19](legacy-polling-purge-2026-10-19.md)
- [One-time test polling cleanup — 2026-10-18](test-polling-cleanup-2026-10-18.md)
- [Remaining local data audit](local-storage-audit.md)
- [Local test-data cleanup](local-storage-cleanup.md)
- [Windows picture jitter — 2026-10-19](playback-jitter-investigation.md)
- [Prepared sources and recovery](source-preparation-next-phase.md)
- [TorBox conversion before source replacement](torbox-transcoding-fallback-plan.md)
- [Vercel reassessment — 2026-10-19](vercel-readiness-2026-10-19.md)
- [TV UI overhaul plan](tv-ui-overhaul-plan.md)
- [TV UI Phase 6 engineering acceptance](tv-phase6-engineering.md)
- [TV QR sign-in implementation](tv-qr-login-plan.md)
- [Retention audit and operational decisions (R01-R03)](retention-audit-and-decisions.md)
- [Retention implementation plan](retention-implementation-plan.md)
- [R22 release review — 2026-10-18](retention-release-review-2026-10-18.md) · [SQL](retention-release-review.sql)
- [R23 retention rollout — 2026-10-18](retention-r23-rollout-2026-10-18.md) · [SQL](retention-r23-enable.sql)
- [R24 post-rollout verification — 2026-10-18](retention-r24-verification-2026-10-18.md) · [SQL](retention-r24-verification.sql)
- [Retention recovery and impact review — 2026-10-19](retention-recovery-impact-2026-10-19.md) · [resume export SQL](resume-recovery-export.sql)
- Early design specs and plans (2026-08): [superpowers/specs](superpowers/specs) and [superpowers/plans](superpowers/plans)
