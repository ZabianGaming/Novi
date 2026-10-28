# Indexer and acquisition review — 2026-10-28

Branch: `codex/indexer-search-review`, created from production `main` at
`f9d2692`. Review completed; runtime changes are not implemented in this commit.

## Findings and proposed order

1. **High: matching rejects valid title/episode formats.**
   `modules/acquisition/release-identity.ts:28` treats the first year-shaped
   number as a year, then truncates the title there (`:35`, `:37`). Thus
   `1917.2019.1080p.BluRay.x264` and
   `Blade.Runner.2049.2017.1080p.BluRay.x264` fail the exact title comparison
   at `:55` when their requested titles are `1917` and `Blade Runner 2049`.
   `modules/acquisition/release-selection.ts:48` additionally compares the
   normalized query's literal `S01E02` marker with candidate text, rejecting
   equivalent `1x02` and `S1E2` episodes even after identity matching succeeds.
   Request-aware title/year parsing and numeric episode comparison should come
   first, with negative controls for wrong titles, years and episodes.

2. **High: configured searches cannot use the supplied metadata context.**
   `modules/indexers/client.ts:19` accepts a query string and always sends
   `t=search&q=...&limit=50` (`:28`). IMDb/type/season/episode from
   `modules/acquisition/prepared-search.ts:10` reach native adapters only;
   `modules/indexers/search.ts:31` calls the configured client without them.
   Add a shared search context including year, then capability-aware movie/TV
   and ID searches with a bounded generic fallback. Movie text currently includes
   year and episode text includes a padded episode marker
   (`app/acquisition-client.ts:129`), but that is not structured provider search.

3. **High: no progressive selection or early stop across indexers.**
   `modules/indexers/search.ts:14` sorts priorities, then launches every enabled
   provider in one `Promise.all` (`:19`). Every search has an eight-second abort
   timer. `modules/acquisition/service.ts:520` waits for all query batches before
   filtering and TorBox cache checks (`:525`, `:535`). A fast usable result cannot
   finish acquisition while another provider is pending. Priority currently
   controls launch/list order, not stages or release scores. Introduce bounded
   priority waves and progressively validate results. Stop future work only when
   a candidate passes identity/language/device rules and is verified cached or
   playable; the first raw torrent is insufficient. Keep an explicit broader
   search path when the first wave finds no usable source.

4. **Medium: provider coverage overlaps and routing can hide independence.**
   `modules/indexers/native.ts:45` routes the 1337x adapter through Torrentio when
   IMDb is available. Torrentio's own upstream provider list also includes 1337x
   (`:150`). These are not two independent direct searches in that case. Direct
   1337x routing has its own reachability risks; verify its current behavior from
   the deployed Worker before deciding to restore it or retain Torrentio fallback.
   Do not assume that another enabled checkbox adds unique coverage.

5. **Medium: failures are not explained to the playback user.**
   Federation preserves provider status and raw counts
   (`modules/indexers/search.ts:45`), but acquisition merges only `.results`
   (`modules/acquisition/service.ts:521`). A provider outage, empty results,
   rejection by matching, and absence from the bounded TorBox cache search can
   all appear as generic failure messages (`:528`, `:538`). Add bounded sanitized
   diagnostics: provider latency/status/count, rejection reason counts and cache
   hits. Never log credentials, signed source URLs or magnet contents.

6. **Medium: fixed caps, duplicate sources and limited fallbacks reduce recall.**
   Most providers return at most 50 entries and acquisition's normal query plan
   is one query, plus an anime absolute-episode query when applicable
   (`modules/acquisition/service.ts:514`). No ordinary title-alias or overflow
   retry follows a filtered-out page. Acquisition deduplicates by provider/result
   ID (`:521`), so the same hash from multiple providers can consume multiple
   positions before `findCachedRelease` truncates to 100
   (`modules/acquisition/cache-priority.ts:8`). That function resolves at most
   12 non-magnet sources. Deduplicate known hashes before those limits; add
   bounded alternate-name/episode or page fallback only after an unsuccessful
   first attempt. Whether caps explain a real miss needs a captured response.

7. **Medium: background backup work and cache policy deserve separate budgets.**
   `modules/acquisition/service.ts:472` prepares up to three verified backups,
   in up to two rounds, and its calls explicitly skip saved versions (`:483`).
   `findCachedRelease` with `limit > 1` may resolve lower-ranked sources even
   after a cached magnet is known (`modules/acquisition/cache-priority.ts:16`).
   Those backups are deliberate recovery work, not proof of an infinite search.
   Separate time/concurrency budgets for first playback and backup preparation.
   Raw prepared discovery is retained only if every provider succeeded
   (`modules/acquisition/prepared-search.ts:17`); foreground-only results are
   discarded when complete (`modules/acquisition/preparation-cache.ts:28`).
   A single failing provider can therefore force otherwise useful warm results
   to be searched again. Consider short partial-result reuse and a provider
   backoff policy, scoped to account and configuration as today.

## What already avoids unnecessary searching

- `startWatch` returns a verified local file immediately
  (`modules/acquisition/service.ts:64`). A ready TorBox copy satisfying the
  streaming target also returns without new indexer discovery (`:77`).
- A ready copy outside that target can trigger a cached-alternative comparison;
  search failure retains the ready copy (`:78`). An unfinished download similarly
  triggers a cached search before Novi continues waiting (`:89`).
- Saved versions still cached in TorBox can bypass discovery (`:517`).
- Quality and size preferences mainly rank candidates rather than rejecting
  all imperfect candidates. Identity, language, unsafe payload, HDR/device and
  rejected-version rules are the material eligibility gates. Preserve those
  protections when improving recall.

## Offline reproduction evidence

Evaluated the real `isRelevantRelease` and `evaluateIndexerRelease` functions
with a fixture provider and empty category hints, without provider traffic:

| Request / returned title | Observed result |
| --- | --- |
| Example S01E02 / Example.S01E02.1080p.WEB-DL.x264 | Accepted (control) |
| Same request / Example.1x02.1080p.WEB-DL.x264 | Identity accepted, selection rejected |
| Same request / Example.S1E2.1080p.WEB-DL.x264 | Identity accepted, selection rejected |
| 1917 (2019) / 1917.2019.1080p.BluRay.x264 | Wrong title; parsed year 1917 |
| Blade Runner 2049 (2017) / Blade.Runner.2049.2017.1080p.BluRay.x264 | Wrong title; parsed year 2049 |
| Example series (2020), S03E02 / Example.2022.S03E02.1080p.WEB-DL.x264 | Wrong year |

The final row is an additional policy gap: an episode's air year can differ from
the series debut. Treat a series-disambiguation year and an episode air year as
different fields rather than blindly dropping year validation.

Validation: 119 existing matching-contract, matching-matrix, cache-priority and
source-preparation tests passed. Their passing status does not cover the missing
cases above. Add regression tests with the fixes, not tests that enshrine these
incorrect rejections. Native routing, configured context, deadlines, progressive
results and provider diagnostics also need deterministic adapter/orchestration tests.

## Provider expansion decision

The code includes eight default-enabled native adapters, one audiobook-only,
and supports administrator-configured Torznab/Newznab endpoints. The actual
enabled configuration and current health were not read or changed in this review.
No live indexer searches, TorBox submissions or downloads were performed.
Existing providers may be disabled, unreachable, duplicated through an upstream
aggregator, or return unusable results; the number of adapters alone cannot
establish coverage. Adding providers before fixing matching and observability
would increase fan-out without identifying the reason for a miss.

Recommended implementation sequence: regression-backed matching fixes; sanitized
per-stage diagnostics; metadata-aware provider queries; progressive first-playback
selection with hash deduplication; bounded fallback and backup budgets; then a
Worker-origin health/coverage comparison using the owner's failed-title examples.
Select additional providers from measured unique usable results and reliability.
