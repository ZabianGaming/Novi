# Indexer and acquisition review — 2026-10-28

Branch: `codex/indexer-search-review`, created from production `main` at
`f9d2692`. The initial review below records baseline behavior. The first matching
fix is implemented as described here; remaining findings are follow-up work.

## Implemented: foreground playback search efficiency

On `codex/playback-search-efficiency`, a ready file that passes matching,
device/HDR and exclusion checks now wins immediately. Its distance from a soft
streaming size/quality target no longer hides it behind another discovery pass.
Preferences still rank existing copies and new releases. Protected copies,
episode identity, wrong-format rejection and explicit source replacement remain.

The browser now makes one foreground acquisition request. The server checks
local storage when applicable, reads the TorBox account once and passes that
snapshot into discovery only if no suitable ready file exists. It also reuses
selection settings and positive/negative hash-cache checks within selection;
the watch page fetches the selected torrent rather than listing the full account.

Progress arrives as bounded newline-delimited JSON with server-reported stages.
An indexer message is emitted when an actual discovery loader runs, rather than
when a prepared search is reused or before the server has checked existing media.
Separate wording identifies account downloads and the provider-wide hash cache.
Older JSON clients remain supported. Structured temporary-link failures retain
the same bounded retry policy; missing/deleted/incompatible sources retain their
polling and replacement limits. Cancelling the stream prevents later submission
stages, although an already submitted provider operation cannot be recalled.

Playback selection now stores one durable `playback-acquisition` activity record
per acquisition request, for both progress-stream and JSON clients. Successful
saved-source resumes produce a record with mode `resume`, explaining why normal
acquisition was skipped. The response exposes the attempt ID through
`x-novi-request-id`; the activity record has the same ID.

Records retain bounded ordered stage/timing history, outcome, foreground indexer
discovery-query counts, cache checks, reuse of an account copy and safe numeric
torrent/file IDs. `indexersContacted` describes discovery started by that request;
it does not count separate speculative preparation or reused discovery results.
The record never contains the raw request, provider response, playback query
string, credentials, magnet or stream URL. Normal admin activity permissions and
server isolation apply. The activity write is best effort with a 1.5-second wait
budget: a diagnostic outage must not turn a playable selection into an error.

The initial console-only tracing did not survive request completion because
hosted Cloudflare logs are disabled. Durable activity records fix that gap without
enabling broad request-log retention or changing the shared database schema.
Existing speculative backup preparation remains a separate, bounded operation.
No schema migrations or production changes are part of this feature branch.

## Implemented: cached MKV delivery and conflicting absolute orders

The owner's exact seasons 1–5 pack is cached and has the desired episode. Its
file is named `Pokemon - 221 - A Parent Trapped! [DarkDream].mkv`, while another
cached season pack uses 223 for the same title. Both differ from the TVDB
absolute-number hint (226); their files numbered 226 name different episodes.

- Carry the episode title through acquisition, polling, resume, retries and
  AirLock checks. For files without an explicit season/episode marker, use a
  meaningful matching episode title instead of assuming one absolute order.
  Explicit conflicting season/episode labels remain rejected.
- Check current TorBox Pro eligibility server-side and permit container fallback
  through its `stream/createstream` API. Preserve known browser codec exclusions.
  Playback sessions select provider HLS when raw-file container checks fail;
  link renewal recreates HLS rather than switching back to the raw file.
- Keep video on the provider CDN. Validate file ownership/readiness/infection,
  HTTPS and CDN hosts, and retain the existing explicit credential-exposure
  policy. Return only the playback URL and file metadata, not stream API tokens.
- Verified the exact cached file with the provider: stream creation succeeded,
  metadata reported H264/AAC, and its playlist returned HTTP 200, HLS MIME type
  and cross-origin support. Only metadata and playlist text were inspected;
  video segments were not downloaded and browser playback remains a user check.

Official contracts: [TorBox API](https://api.torbox.app/docs) and the
[published API collection](https://api-docs.torbox.app/). No provider settings,
database schema, search fan-out or production deployment changes are included.

## Implemented: episode formats and season-pack ranges

- Add shared numeric episode matching for padded/unpadded `S05E12`, `S5E12`,
  and `5x12`, taking structured request season/episode ahead of the text query.
  Wrong episodes, seasons and number prefixes such as E120 remain ineligible.
- Admit explicit season ranges containing the requested season, including
  `S01-S19`, `Seasons 1 to 19`, and en-dash variants. Reversed/outside ranges and
  conflicting explicit episode labels are rejected. Recognize plural Seasons as
  a series marker while retaining exact title/category/language/device gates.
- A range is discovery evidence only. Ready-file selection must find the requested
  episode or the existing metadata-supplied absolute number. An explicit wrong
  episode in a basename cannot inherit identity from its directory or torrent.
  A sole unnumbered video may still inherit an exact episode torrent name;
  multiple unnumbered videos cannot. Device and source-exclusion checks remain.
- Regression fixtures include the observed Pokémon H264 S01-S19 release,
  positive/negative range boundaries, alternative episode formats, and selection
  of only S05E12 from a pack containing other seasons/episodes. The fixture also
  checks missing, excluded and device-incompatible target files.

No provider settings, search fan-out, TorBox cache policy or absolute-order mapping
changes are included. Numeric movie-title years, verified season-name aliases,
metadata-aware queries, diagnostics and staged searches remain follow-ups. This
fix makes matching candidates discoverable; it cannot certify their live cache
availability or actual streams without playback validation.

Validation for this phase: all 1,122 application tests and the production build
pass, along with TypeScript and scoped ESLint. This includes seven new regression
tests and the corrected pre-existing public-playlist-count assertion. No live
TorBox submissions or downloads were used for verification.

## Follow-up: TorBox large-pack responses

The owner's subsequent “TorBox returned too much data” message originates in
Novi's JSON response-size guard, previously 1,000,000 characters for every API
response. Enabling multi-season candidates exposed large file-list metadata that
could exceed that guard before file selection or link generation.

Torrent `mylist` reads, including single-ID lookups and subtitle metadata, now
accept up to 8 MiB while reading/cancelling the stream at a byte limit. Other
control/link responses retain the smaller 1 MB cap. Account pages shrink on this
specific size failure and retry the same offset; authentication/rate-limit errors
do not cause pagination retries. Total account reads retain explicit record,
request and cumulative metadata bounds. No partial list is reported as complete.

The [official TorBox SDK documentation](https://github.com/TorBox-App/torbox-sdk-js/blob/main/documentation/services/TorrentsService.md#gettorrentlist)
documents torrent-level `id`, `limit` and `offset`; file-level pagination is not
assumed. File IDs/names are retained for target-episode, readiness and infection
checks before requesting a playback link. Regression fixtures cover metadata
larger than 1 MB through episode/subtitle link creation, oversized/chunked body
cancellation, page continuity and preserved small-response/error limits. Live
playback of the owner's selected torrent remains the acceptance check on preview.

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

## Owner example: Pokémon season 5, episode 12

Checked read-only on 2026-10-28 after the owner supplied this failed playback case.
TVDB series 76703 / IMDb tt0168366 identifies episode 208540 as **A Parent
Trapped!**, S05E12, aired 2001-10-25, with absolute number **226**. The series
debut year is 1997 and its genres include Anime, so Novi builds
`Pokémon S05E12` and the anime fallback `Pokémon 226`.
The [official Pokémon TV episode](https://www.youtube.com/watch?v=nESCOwke9s4)
also identifies A Parent Trapped as season 5, episode 12. Do not silently convert
between absolute-number conventions without an explicit episode-order mapping.

Three existing public native adapters were queried from the local maintainer
machine using the current adapter code and an eight-second deadline. No TorBox
calls or submissions were made; these are not Worker-origin health measurements
or a reproduction of the owner's original request at the original time.

| Adapter / query | Observation |
| --- | --- |
| Torrentio / IMDb tt0168366:5:12 | 21 normalized candidates; 4 accepted by `isRelevantRelease` |
| ThePirateBay / Pokémon S05E12 | Successful response with zero candidates |
| AnimeTosho / Pokémon 226 | Request failed from this machine |

The four accepted Torrentio results were season-5 packs. Two explicitly advertise
480p HEVC/x265; two do not identify their codec. Their TorBox cache membership,
contained filenames, actual audio/video streams and compatibility with the owner's
registered device were not inspected, so acceptance here does not certify playback.

A concrete recall gap appeared in the returned set: the H.264 pack
`Pokemon.S01-S19.DUBBED.WEBRip.AAC.2.0.x264-SRS` passed correlated identity
matching but failed the later episode/season-pack gate. The returned complete-series
packs also failed eligibility. A season-range-aware check could preserve such
candidates for target-file validation, but a pack name alone must not certify that
the exact episode exists or prevent later file/codec validation.

Additional offline probes using this actual request accepted
`Pokemon.S05E12.1080p.WEB-DL.x264` and `Pokemon - 226 [Dual Audio]`, but rejected
`Pokemon.5x12.1080p.WEB-DL.x264` and
`Pokemon.Master.Quest.S05E12.1080p.WEB-DL.x264` under an uncorrelated fixture
provider. The latter needs a verified series/season alias, not broad token matching.

Prioritize episode-format/season-range matching and explicit order/alias metadata
for this case, then inspect sanitized cached-source and device-rejection outcomes
before concluding more providers are necessary. Existing returned candidates make
"no indexer returned anything" an insufficient explanation for this snapshot.
