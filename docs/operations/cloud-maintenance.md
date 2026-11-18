# Cloud maintenance — phase 3

> This covers the operational sweep (sessions, events, retention). Deferred,
> interval-based housekeeping (cleaning obsolete or superseded records) must use
> [scheduled maintenance](scheduled-maintenance.md) instead; see
> [ADR 0002](../../architecture/decisions/0002-scheduled-maintenance.md).

Implemented; disabled by default. No live configuration or database changes made.
Local Novi continues using its media-worker task tick. Cloud acquisition stays
foreground/reopen-driven; maintenance never searches for or imports media.

## Before enabling

1. Apply `supabase/migrations/202610240001_cloud_maintenance.sql` after the existing
   migrations. It adds bounded session expiry and bounds lease recovery to 100
   rows per recovery RPC, including recovery inside an atomic claim.
2. Keep all nine operational stores on Supabase, with stable `NOVI_SERVER_ID`,
   deployment credentials and the original `NOVI_CONFIG_ENCRYPTION_KEY`.
3. Configure deployment-only values:

| Variable | Production | Isolated preview |
|---|---|---|
| `NOVI_DEPLOYMENT_MODE` | `cloud` | `cloud` |
| `NOVI_CLOUD_MAINTENANCE_ENABLED` | `true` when ready | Leave unset unless testing maintenance |
| `NOVI_DEPLOYMENT_ENVIRONMENT` | `production` | `preview` |
| `NOVI_PRODUCTION_SERVER_ID` | Production namespace | Production namespace, for comparison |
| `NOVI_CLOUD_MAINTENANCE_SERVER_ID` | Must equal `NOVI_SERVER_ID` | Must equal preview `NOVI_SERVER_ID`, distinct from production |
| `NOVI_CLOUD_MAINTENANCE_TOKEN` | Dedicated random secret, at least 32 characters, for HTTP entry only | Separate secret if HTTP entry is needed |

Preview uses a separate namespace, preferably a separate Supabase project. Do
not copy the production environment label, enable flag or triggers into previews.
The pins detect mismatched IDs; they cannot detect a preview deliberately
configured with every production value, including the production label.

## Invocation

- Worker exports a [Cloudflare scheduled handler](https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/).
  Configure a five-minute Cron Trigger when phase 5 creates the deployment
  profile. The hook awaits completion and reports failures to the scheduler.
- Alternatively, an external scheduler can `POST /api/v1/internal/maintenance`
  with `Authorization: Bearer <NOVI_CLOUD_MAINTENANCE_TOKEN>`. Viewer sessions and
  the local media-worker token are insufficient. Do not put the token in URLs.
- No trigger, automation, deployment or public endpoint was provisioned in phase 3.
- Cloud Tasks administration appears when maintenance is enabled; owner/admin
  authorization still applies. Manual actions queue work for the next tick.

## Work and limits

- `playback.expire-sessions`: at most 100 stale sessions per task; server-scoped,
  atomic, no worker cleanup or media traffic.
- `events.dispatch`: bridge at most 50 catalog events, deliver at most three
  outbox events per task. Preserve event leases and idempotent activity receipts.
- `activity.prune`: available only with `NOVI_RETENTION_EXECUTION_ENABLED=true`.
  Preserve database retention gates and existing one-attempt/twice-daily policy;
  call one operational batch capped at 100 total deletions.
- Global personal resume-position expiry is excluded: its existing RPC is not
  server-scoped. Existing local maintenance retains that separate opt-in policy.
- No cloud executors for acquisition, media processing, filesystem library work,
  backups or bulk metadata refresh. Metrics remain local-only.
- One sweep: at most two jobs, 40 operational Supabase HTTP calls, 25-second
  overall signal, 10-second transport timeout and 15-second task-operation cap.
  No draining/catch-up loop. A deadline or ambiguous response can leave a lease
  until the next sweep; existing fenced recovery and stored retry policy apply.
- Process caches/coalescing are optimizations. Durable schedule bucket keys and
  atomic claims coordinate independent workers; caches include project/server.

## Verification

Isolated PostgreSQL tests cover bounded expiry, foreign/fresh session protection,
repeated/cold schedulers, competing workers, receipts, bounded recovery, role
permissions, token failures, disabled/misconfigured previews, cancellation and
request limits. Real Workers runtime/quotas and family-device acceptance remain
phases 4–5. No claim that the free plan's runtime limits have been measured yet.
