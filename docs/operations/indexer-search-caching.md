# Indexer search caching

Provider search results are separate from manual magnets, playback preferences
and TorBox cache availability. The common federated search layer serves Version
Manager, automatic acquisition, audiobook searches and Settings test searches.
No background refresh or additional media import is performed.

## Policy

- Successful candidates: 30 minutes; successful empty results: three minutes.
- On provider failure, retain the last successful result for at most 24 hours
  from its original fetch. Failures never overwrite it with a successful miss.
- HTTP 429: honor a positive Retry-After in seconds or HTTP-date form, capped at
  one hour. Without it, pause for one minute, doubling after repeated rate limits
  up to 15 minutes. Successful upstream responses reset the backoff, and so does
  a rate limit more than 30 minutes after the previous cooldown ended
  (`202612050003_indexer_rate_limit_recovery.sql`, mirrored by the temporary
  cache). Hosted Novi leaves Cloudflare from IP addresses shared with other
  customers, so a provider can refuse Novi's first request in hours; a long
  pause would hide it long after the refusal cleared (Frosty the Snowman,
  2026-12-05: Torrentio and ThePirateBay were paused for 40 minutes).
- A quick failure (HTTP 429 or 5xx within four seconds, not a timeout or 403)
  gets one immediate second try after 750 ms, for at most two providers per
  federated search to stay within the Workers Free subrequest budget.
- When Watch Now finds nothing and some providers were busy (cooling down,
  paused after a failure, or not answering), it returns `503
  search_sources_busy` with Retry-After set to when every busy provider can be
  searched again, and a message telling the viewer to wait. The web player
  counts down and searches once more on its own when that wait is two minutes
  or less. `404 no_acquisition_candidate` now means every provider answered.
- Before giving up, Watch Now tries a saved link it had passed over (quality,
  size, HDR or another preset). If sources were busy it also starts a background
  search (`LinkFinderWorkflow`) that retries for about eight hours; see
  [scheduled maintenance](scheduled-maintenance.md).
- Other failures pause the same query for 30 seconds. Cached successes can still
  be served during provider cooldowns without contacting the provider.
- Refresh can bypass normal freshness after one minute, but cannot bypass a
  cooldown, failure backoff or an active request lease.

Each provider/query has its own entry. Keys hash normalized search context and
provider configuration, including credentials and network-policy settings;
credential/configuration changes cannot reuse the old configured-provider entry.
Raw credentials and query text are not stored in keys. Cached source URLs can
contain private provider parameters, so payloads remain server-only behind RLS
and service-role permissions. All shared operations are server-scoped.

Native Torrentio keys use IMDb identity and episode context because its wire
request ignores text query suffixes. When full Torrentio and IMDb-based 1337x
are both enabled, 1337x is included through Torrentio instead of making a second
request. With Torrentio disabled, the dedicated 1337x request still operates.
Both paths share a provider cooldown and concurrency lease.

## Coordination and storage

Supabase stores candidate payloads and provider state. Atomic advisory-locked
claims admit one active request per provider/configuration scope. Fifteen-second
leases outlast the eight-second upstream deadline; completion checks the lease
token, query and expiry so abandoned owners cannot overwrite newer responses.
Concurrent identical requests in an isolate share one promise. Other isolates
wait a bounded interval for a shared result; a slow/busy provider produces a
retry message rather than launching a competing request.

A federated search claims every provider in one call
(`novi_claim_indexer_searches`) and records every outcome in one call after the
last provider answers (`novi_finish_indexer_searches`). That is two round trips
per search instead of two per provider, which keeps a cold acquisition inside
Workers Free's 50 subrequests (see
[the 2026-11-23 investigation](acquisition-subrequest-limit-2026-11-23.md)).
Busy providers are re-claimed together. Until
`202611250001_indexer_search_batches.sql` is applied, the store falls back to the
per-provider functions.

Apply `supabase/migrations/202611170001_indexer_search_cache.sql` manually after
review. This implementation does not apply migrations to the shared hosted
database. Both the tables and RPCs deny anonymous/authenticated client access.
The migration is additive and does not touch saved versions, TorBox downloads,
automatic associations or task schedules.

Until the migration is applied, or during database outages, each isolate uses a
bounded temporary cache and local cooldowns. That fallback cannot coordinate
different isolates or survive restarts. Shared-store failures are retried after
60 seconds, and failed cache writes never turn successful provider responses
into failures. Version Manager exposes temporary-cache status under diagnostics.

Production success writes may evict at most 20 payloads older than 24 hours in
the same server scope. Preview explicitly disables this eviction. Payloads are
also size-limited (512 KiB shared, 256 KiB temporary); temporary storage retains
at most 64 entries. Provider-state rows are small and retained across payload
expiry. This is cache eviction, not the future general maintenance scheduler.

## Version Manager

The result summary reports the oldest contributing provider timestamp separately
from the fresh TorBox availability check. Stale results are identified. The
collapsed diagnostic section lists failed providers, safe failure reasons and
retry times. Refresh uses the same cache policy and never bypasses provider
cooldowns. Only actual failed upstream attempts count toward repeated-provider
error reports; repeated reads of a cooldown do not inflate that count.

TorBox availability is checked independently on every manual candidate search,
and cached-only imports check it again immediately before submission. A cached
candidate therefore does not promise that the torrent remains cached in TorBox.

## Validation

Tests cover freshness/misses, stale expiry, same-query coalescing, cross-coordinator
sharing, cooldowns across queries, Retry-After, exponential reset, lease fencing,
server/configuration isolation, missing-schema/write-failure fallback, bounded
production eviction, preview preservation and database permissions. Integration
checks cover Torrentio deduplication, credential changes, diagnostic presentation
and independent TorBox verification. No live provider traffic is required.
