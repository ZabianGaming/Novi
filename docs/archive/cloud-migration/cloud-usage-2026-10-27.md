# Hosted free-tier usage check — 2026-10-27

Read-only Cloudflare GraphQL analytics through the existing Wrangler OAuth login.
No configuration, billing, deployments or provider traffic changed for this check.

Window: 2026-10-27 00:13 UTC to 2026-10-28 00:13 UTC
(Oct 26 8:13 p.m. to Oct 27 8:13 p.m. America/New_York).

| Measurement | Observed | Workers Free comparison |
| --- | --- | --- |
| Account requests, last 24h | 1,483 | 100,000/day, about 1.48% |
| Account requests, completed Oct 27 UTC day | 1,483 | Same daily allowance |
| Novi preview requests | 1,481 | Included in account total |
| Novi CPU median | 11.254 ms | Nominal 10 ms/request |
| Novi CPU P99 | 192.724 ms | Above nominal free CPU budget |
| Novi invocation errors | 0 | No resource-limit outcomes returned |
| Novi client disconnects | 15 | Separate from execution errors |
| Novi outgoing subrequests | 3,703 (2.50/request average) | 50/request; maximum not established |

Confirmed analytics schema reports CPU quantiles in microseconds; values above
are divided by 1,000. The total includes 1,466 successful and 15 disconnected
invocations. Two additional account requests were attributed to an unknown script.
These are adaptively sampled analytics aggregates, not an independent request log.

Request volume has substantial headroom. CPU is not comfortably inside the Free
budget. Cloudflare documents runtime CPU flexibility/rollover, so zero errors is
not proof of reliable CPU headroom. The window spans multiple deployments and
returned no Novi metrics in the latest two hours; do not attribute its CPU numbers
solely to the current revision or treat it as a concurrent-viewer benchmark.

Next: profile the current deployed revision during browse/search/playback/version
switching and simultaneous viewing; separate route CPU from upstream waiting.
The login can read analytics and Worker settings, but billing subscription reads
returned 403. The reported usage model `standard` alone does not verify the
account's billing plan. No upgrade or settings change was made.

References: [Workers limits](https://developers.cloudflare.com/workers/platform/limits/),
[CPU metrics and rollover](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/#cpu-time-per-execution),
[Workers GraphQL metrics](https://developers.cloudflare.com/analytics/graphql-api/tutorials/querying-workers-metrics/).
