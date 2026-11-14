# Vercel reassessment after direct TorBox downloads

Follow-up: [conservative direct playback](../../playback/conservative-direct-playback.md) removes
the mandatory local FFprobe dependency from direct acquisition and resume, while
retaining inspection for explicit Novi conversion. This resolves that specific
blocker below; hosting adaptation, maintenance and optional subtitle-worker
behavior still need their own deployment work.

Reviewed October 19, 2026, after merging `torbox-direct-downloads` into `main`.
This is a source/documentation assessment, not a deployed Vercel benchmark.
The owner confirmed real direct downloads and the corrected desktop layout.

## Verdict and intended scope

Vercel Hobby is a credible target for household Novi: discovery, torrent/file
matching, indexer search, TorBox submission, direct streaming/download handoff,
resume, viewing history and measured watch time. Supabase remains authoritative
for application data; TorBox retains and delivers media. No additional persistent
media store or always-running media container is inherently required for this
scope. The current application still needs deployment and runtime changes.

The owner accepts checking TorBox when Novi reopens instead of continuously
monitoring acquisitions while browsers are closed. TorBox continues downloading
independently. Conversion fallback and local-library imports are not requirements
for the proposed hosted edition. Disabling/retiring those routes is migration
work; their existing local behavior was not removed by the download branch.

## What is now ready

- `modules/downloads/direct.ts` resolves an original file within the configured
  TorBox account and returns a safe provider URL. It does not fetch media bytes,
  stage files or invoke the worker. The API authenticates before issuing a link.
- The Downloads page uses TorBox-only acquisition, preserves browser/device
  capability selection and never requests a new prepared MP4 export.
- Streaming direct sessions and direct downloads avoid ongoing Novi video relay.
  Cloud mode already supports canonical catalog/source/device/direct-session
  operations without a local DB binding. Personal records stay in Supabase.
- Device download records retain source references/display metadata, not signed
  CDN URLs. Old prepared exports are still accessible only on their existing host.

## Remaining migration work

| Area | Current source evidence | Required hosted behavior |
| --- | --- | --- |
| Build/runtime | `vite.config.ts` selects Cloudflare/Vinext/Sites bindings; `worker/index.ts` hydrates encrypted settings before routing. `scripts/start-web.mjs` initializes SQLite. | Add a Vercel-compatible build target; preserve settings hydration, cookies/authentication, routing and assets without local SQLite. Current upstream Vinext documents Nitro deployment; verify against Novi's pinned `1.0.0-beta.2`, not only upstream main. |
| Compatibility inspection | `modules/acquisition/hdr-verification.ts` opens worker handles and runs FFprobe before accepting ready direct sources. Item playback-info also probes resume sources. `modules/library/config.ts` permits only loopback worker addressing. | Remove the mandatory local-worker dependency. Use device capability/release hints with clearly stated uncertainty, or prove a bounded independent metadata probe in a function. A container is not assumed necessary. |
| Polling/reopening | `app/acquisition-client.ts` polls while open with bounded retries. `services/media-worker.mjs` separately wakes acquisition/task ticks. | Retain foreground checks; reconcile pending sources against TorBox on return. Prove interrupted/new acquisition does not submit duplicates. Do not rely on background timers after a function returns. |
| Maintenance | `app/api/v1/internal/tasks/tick/route.ts` requires a DB binding; executors include legacy file/backup/transcode work. | Separate relevant cloud maintenance from local-library tasks. Provide bounded authenticated scheduled/on-demand execution for cleanup, session expiry and events; preserve retry/idempotency and retention protections. |
| Media fallbacks | Conversion, local playback and legacy exports still use worker/disk. Subtitle resolution first tries embedded extraction through the worker; sidecar/external-provider fallbacks can work without it. | Disable or explicitly gate unavailable actions. Preserve external subtitles where feasible; do not silently relay a movie through a function. |
| Process-local state | TorBox guards keep URL issuance, cooldowns and concurrency gates in maps. Settings hydration is cached per process. | Treat caches as disposable. Validate cold starts and concurrent isolates; use shared coordination where provider-wide limits require it. |
| Provider reachability | Indexer/metadata/TorBox requests currently execute from the existing server's network. | Test configured providers from a real Vercel preview region; local success does not establish datacenter reachability or latency. |
| Origin/secrets | Supabase callbacks, public URL, worker/bootstrap secrets and server identity currently target the existing installation. | Configure production/preview environments and callback allowlists, keep service keys server-only and preserve encryption key/server ID. Avoid preview side effects on production queues. |
| Device-local state | Downloads lists, offline player assets and outboxes are origin-scoped. | Plan old-origin outbox synchronization before switching. Users sign in and prepare offline support on the new origin; downloaded Files/VLC media remains on the device. |

Compatibility is the main tradeoff: original-file downloads do not guarantee
Safari playback. Current checks improve that assurance using FFprobe. Removing
the probe reduces certainty; a browser capability report alone cannot identify
the codecs actually present inside a torrent file. A bounded cloud probe is an
option to investigate, not an already-verified Vercel capability in Novi.

## Free-plan fit

Official limits checked October 19, 2026:

- [Vercel Hobby](https://vercel.com/docs/plans/hobby): 1,000,000 function
  invocations, 4 active CPU hours, 360 GB-hours memory, 100 GB fast data transfer
  and a separate 10 GB fast origin transfer allowance. Personal non-commercial
  use only. Hitting limits can interrupt availability until usage recovers.
- [Function limits](https://vercel.com/docs/functions/limitations): Hobby maximum
  duration 300 seconds and memory 2 GB. Provider searches should be bounded and
  measured; browser-side waiting is not one long-running server invocation.
- [Runtime limits](https://vercel.com/docs/functions/runtimes): read-only runtime
  filesystem with 500 MB temporary scratch. Also verify adapter function bundling
  against Hobby's framework-dependent function-count limits.
- [Hobby cron](https://vercel.com/docs/cron-jobs/usage-and-pricing): each cron job
  runs at most daily with an hour-wide timing window. Do not transplant the
  current seconds/minutes worker loop. Maintenance cadence needs explicit design.
- [Supabase allowances](https://supabase.com/docs/guides/platform/billing-on-supabase):
  500 MB database per project and 5 GB egress; most usage quotas are organization
  scoped. Actual physical database usage/egress has not been measured in this review.

Household use plausibly fits both free tiers when media bypasses them. This is
an estimate, not a capacity guarantee. The existing 10-second video heartbeat
alone produces 360 requests/viewing hour or 108,000/month for 10 aggregate hours
per day. Progress, watch-time ingestion, authentication, searches and maintenance
are additional; one Novi request may make multiple Supabase calls. Track compute,
database responses/size and artwork traffic as well as invocation count.

## Recommended sequence and release gate

1. Prove a Vercel-compatible build and authenticated Supabase-only browsing with
   no D1/R2/local worker bindings; validate routes/assets and cold starts.
2. Remove or replace required worker probes; gate legacy local/conversion/export
   routes. Exercise search, ranking, TorBox submit/readiness, browser-close/reopen,
   direct play/download, cross-device resume and watch-time reporting end to end.
3. Deliver bounded cloud maintenance with explicit cadence and existing safety
   controls, including source/session/event handling and backup/recovery ownership.
4. Verify provider networking and iPhone/iPad/desktop handoffs on the cloud origin.
   Use isolated preview data/settings for mutation tests.
5. Measure representative usage for a week, project a month with headroom, and
   verify data preservation/rollback before changing the public URL.

Validation for the merge: the merged code tree matches the tested feature branch.
The branch previously passed 971 full-suite tests and subsequent focused UI/layout
checks. All 23 focused direct/acquisition/security checks and TypeScript pass on main;
no hosting, database, retention-control or scheduled-job change is part of this review.
