# Phase 4 — provider and direct-link readiness

Status: local implementation, initial hosted connectivity and deployed-preview
bootstrap/sign-in smoke verified; device/application acceptance pending.
Branch: `conservative-direct-playback`. The temporary probe was removed. A full
Novi preview is now deployed with explicit shared-project consent, a distinct
server namespace and maintenance disabled. The owner applied the two cloud SQL
migrations, and both RPCs were verified. No reset, deletion or media transfer ran.

2026-10-26: Workers setup and Wrangler login are complete. The first hosted
public-endpoint check ran from ATL; see `cloud-connectivity-2026-10-26.md` for
results and their limits. A Supabase rebuild was replaced by owner-authorized
reuse of the existing project; see `shared-project-preview.md` for current status.

## Implemented

- TorBox URL caches/in-flight requests are scoped by hashed Supabase project,
  server identity and TorBox account, then playback session and file. Cold
  instances request fresh links; correctness does not require instance affinity.
  Cache size and concurrent issuance are bounded. Account rotation during link
  issuance fails closed. Prepared-search fingerprints include project identity.
- Keep links in process memory for at most 150 minutes. Renewal hints use the
  actual remaining cache lifetime, with a five-minute margin. Renewal explicitly
  discards the cached URL. Separate requests do not guarantee TorBox issues
  different underlying CDN URLs.
- Cloud renewal admission uses one atomic, server/user/session-scoped timestamp
  in Supabase, enforcing ten seconds between attempts across instances. Local
  Novi retains its process-local throttle. Ownership and live/direct-session
  checks precede issuance; unavailable admission fails closed.
- Browser URL credential checks and explicit exposure consent remain mandatory.
  Provider errors use safe messages rather than echoing arbitrary upstream
  details. No CDN URLs, credentials or device IPs enter the renewal table.
- Cloud indexers require public HTTPS, even when a saved local-connector
  permission is enabled. Stored private configurations remain readable; local
  Novi retains explicitly permitted private connectors. Literal/local hostname
  checks do not resolve DNS or prove protection against DNS rebinding.
- Add manual, read-only preflight: at most ten configured indexer caps probes,
  five seconds and 64 KiB per response, no redirects, no response/error bodies
  in reports. TorBox gets one health call. Native searches remain explicit.

Before enabling cloud mode, apply
`supabase/migrations/202610240002_direct_link_renewal.sql` after the existing
playback migrations. It adds a timestamp and service-role-only RPC; no signed
URLs are persisted. This migration has not been applied to the live database.

## Repeatable local preflight

```powershell
node --env-file-if-exists=.env --env-file-if-exists=.env.local scripts/cloud-preflight.mjs
# Explicit connectivity checks; never scheduled:
node --env-file-if-exists=.env --env-file-if-exists=.env.local scripts/cloud-preflight.mjs --probe
```

The script hydrates existing configuration and emits sanitized JSON to stdout.
Keep any saved report outside Git. On 2026-10-24 the local probe found no saved
custom indexers and TorBox was reachable in 243 ms. Total preflight: 745 ms wall,
125 ms Node process CPU, four outbound requests including configuration reads.
These are one local run, not Workers CPU, SSR/search or playback benchmarks.

## Provider inventory / hosted acceptance

| Path | Public origins to verify from hosted preview |
|---|---|
| TorBox | `api.torbox.app`, issued CDN origin after existing browser safety checks |
| Native indexers | `audiobookbay.lu`, `apibay.org`, `feed.animetosho.org`, `www.limetorrents.fun`, `www.torrentdownloads.pro`, `1337x.to`, `isohunt-official.lol`, `torrentio.strem.fun` |
| Metadata | `api4.thetvdb.com`, `openlibrary.org` |
| External subtitles | `api.opensubtitles.com`, permitted OpenSubtitles download hosts, `api.subdl.com`, `dl.subdl.com` |
| Custom indexers | Enabled public HTTPS endpoints in the installation's saved configuration |

- Run one controlled actual search per required enabled provider from Workers;
  check bot challenges, 403/429, timeouts and download-link resolution. A caps
  probe or current indexer health configuration status is not a search test.
- Test fresh and renewed playback/download links on Windows and iPhone/iPad,
  including Safari/VLC, home versus another device network, seeking/range 206,
  resume, expiry, concurrent sessions and CDN CORS. Media goes TorBox-to-device.
- TorBox currently documents three-hour links and warns against sharing one
  link among apps/devices. Its optional `user_ip` selects a nearby CDN; this does
  not establish cross-IP authorization behavior. No inferred client IP was added.
- With local Novi stopped, measure cold/warm SSR, search and playback startup,
  Worker CPU/subrequests and Supabase idle requests. Verify independent instances
  and account/config changes under real load; preparation deduplication is still
  per instance and can repeat provider searches on simultaneous cold instances.
- Run supported no-D1 flows, outage cases and preview namespace isolation before
  cutover. Hosted connectivity/device/CPU checks remain open in the main plan.

Verification: mocked cold/warm/account/session cache isolation and rotation;
expiry/refresh hints; poisoned credentials; bounded probes; PostgreSQL concurrent
renewal, ownership, namespace, permission and outage fixtures; existing playback
API and local behavior regressions. No test substitutes for hosted acceptance.

References: [TorBox link guidance](https://support.torbox.app/en/articles/15315517-why-are-my-download-links-not-working),
[TorBox download-link SDK](https://github.com/TorBox-App/torbox-sdk-js/blob/main/documentation/services/TorrentsService.md),
[Workers runtime metrics](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/).
