# Future improvements

Known follow-ups from product discussions and the
[2026-11-13 code audit](../archive/code-audits/code-audit-2026-11-13.md) cleanup. Each entry says what
was observed, why it was left, and where to start. Remove an entry when it is
done.

## Bugs and test gaps

### Media worker handlers are returned without `await`

- **Where:** the request handler in `services/media-worker.mjs`
  (`return found.route.handler(...)` inside `try`).
- **Problem:** returning a handler's promise without awaiting it lets an async
  throw escape the `try`/`catch`. A malformed or oversized request body
  (`readJsonBody` throws) then becomes an unhandled rejection instead of a 500
  response, and current Node stops the process on unhandled rejections.
- **Why deferred:** the WP-6 router change kept dispatch identical on purpose.
  The behaviour predates the audit.
- **Fix:** `return await found.route.handler(...)`. Consider mapping
  `RequestBodyError` (`status`/`code`) to 400/413 in the same `catch`. Add a
  spawn test that posts invalid JSON and asserts the worker answers and stays up.

### `tests/audiobook-progress.test.mjs` fails when run on its own

- **Problem:** `node --test tests/audiobook-progress.test.mjs` fails with
  `ERR_MODULE_NOT_FOUND`: `modules/audiobooks/cloud-store.ts` imports
  `../accounts/personal-data-cloud` without a `.ts` extension, which plain Node
  cannot resolve. It passes inside `npm test` and failed the same way before the
  audit.
- **Start:** find why `npm test` resolves it (test order, a loader, or the
  `NOVI_AUTH_DISABLED_FOR_TESTS` environment), then fix the import or the test so
  it passes in isolation.

### My Content: local-mode Novi delivery ignores web keys

- **Where:** `modules/playback/delivery.ts` (`directResponse`, `hlsArtifact`).
- **Problem:** both still parse TorBox provider keys as `<id>:<file>` only. In a
  local deployment with Novi delivery (direct streaming off, or "Try streaming
  through Novi"), a My Content web video fails with "TorBox source mapping is
  invalid."
- **Why deferred:** the hosted cloud blocks Novi delivery, so preview and
  production are unaffected.
- **Start:** use `parseTorBoxSourceKey` and pass `kind` to
  `openGuardedTorBoxStream`, or return a clear 409 for web sources.

### My Content: AirLock is checked only when a video is first opened

- **Where:** `playback-info` and the `direct-url` renewal route.
- **Problem:** once `item_custom_web_*` is registered, later sessions and link
  renewals don't re-check that the web download is still AirLocked.
- **Why deferred:** it exposes nothing outside the household's own TorBox
  account. **Start:** check `download.airlocked` in the web branch of
  `TorBoxClient.readyFile`.

### My Content collections: smaller follow-ups

- Two simultaneous creates can get the same position or pass the 100 cap (the
  read and the insert are separate calls). A transactional create function
  would close it.
- Saving a new order replaces the collection's whole list, so a video added
  from All content (in another tab, or by another admin) while someone is
  reordering is dropped when they save. Compare `updated_at` before writing.
- The TV labels the main row "Saved in AirLock"; desktop says "All saved videos".
- A PATCH with an empty body still writes `updated_at`.

### My Content: put re-added videos back in their collections

- **Where:** `loadMyContent` in `modules/my-content/library.ts`, and the
  Missing videos page.
- **Problem:** a video saved to TorBox again gets new IDs, so it does not return
  to the collections that listed it before; it shows as a new video while the
  old entry stays on Missing videos.
- **Why deferred:** owner's choice (2026-11-15), as a follow-up to the video
  names table.
- **Start:** when a new video's file name (and size, if recorded) matches a
  missing video's `file_name` in `novi_custom_videos`, offer "Found
  'Birthday.mp4' again; put it back in 'Family'?". On yes, swap the old
  reference for the new one in each collection, in the same position, and carry
  the display name over.

### My Content artwork: smaller follow-ups

- Removing or replacing artwork leaves the old signed URL in the Workers edge
  cache (up to a year) for anyone who already has that link. Delete the cached
  entry on remove/replace, or use a shorter `s-maxage`.
- Admin "uploaded" flags come from signed URLs, so without
  `NOVI_CONFIG_ENCRYPTION_KEY` an existing upload shows as Upload with no Remove.
  Derive them from the stored versions instead.
- A collection deleted mid-upload returns 503 instead of 404 (foreign-key error
  23503 is not mapped).
- Editor preview object URLs are revoked only when the editor unmounts.
- Empty artwork slots describe the fallback instead of showing it dimmed.
- A malformed collection ID gets the generic 404 page instead of "This
  collection isn't available."
- An artwork cache miss decodes up to 1.4 MB of base64 in a JavaScript loop;
  check Worker CPU time, and use `Uint8Array.fromBase64` where available.

## Deferred refactors

### Split `modules/acquisition/service.ts` (audit 2.5)

- The proposed boundaries create a circular import: `submitBestTorrent`
  (submit) calls `playbackSelection` and `promoteVerifiedLiveRelease` (watch),
  while `startWatch` (watch) calls `submitBestTorrent`.
- Four tests compile `service.ts` source directly to reach private functions,
  so any split also reworks those tests.
- **Start:** choose boundaries along the dependency direction (for example a
  shared selection/verification module both sides import) and move the private
  functions the tests need behind small exported helpers first.

### Extract library import from the media worker (audit 6.1)

- `createImport`, `importMedia`, `verifyAssets`, `discoverLocalAssets`, roots
  and staging configuration remain in `services/media-worker.mjs`.
- They reassign shared state at runtime (`staging`, `roots`, `libraryIndex`)
  that `loadJob`, `deleteAsset` and `health` also read.
- **Start:** hold that state in one object (for example `const library = { root,
  staging, roots, index }`) inside the worker, then move the functions into
  `services/library-import.mjs` with a factory like `createCompatibleHls`.

### One TorBox client per acquisition tick

- `runAcquisitionTick` still constructs a `TorBoxClient` per queued row through
  `progressLibraryRequest`. Passing one through means changing that exported
  signature; the gain is small because the client is cheap and stateless.

### Remaining non-RFC problem helpers

- Five routes still build their own error bodies instead of using
  `modules/http/problem.ts`: `acquisition/versions`, `versions/rejected`,
  `library/airlock`, `search-history` and `watch-time`. Their clients may read
  the current shape, so check each client before converting.

### Shared route access helper

- A `requireUser`/`requireStorage` helper was skipped in WP-1 because route
  tests stub `getNoviUser` and `getRuntimeBindings` by module specifier. Revisit
  together with the auth interface below.

### Relative import style in `modules/` (audit 7.2)

- 14 files mix `./x.ts` and `./x` relative imports. The audit suggested the
  extension-less form, but that is the form plain Node cannot resolve (see the
  `audiobook-progress` test above), and many tests stub dependencies by the exact
  specifier string, so changing either direction breaks those stubs.
- **Start:** if standardizing, prefer `.ts` (works under Node, Vite and tsc with
  `allowImportingTsExtensions`) and update the matching test stub keys in the
  same change. List the mixed files with the loop in the audit's 7.2.

## Product and architecture decisions

### Replace automatic format exclusions with evidence-based playback ranking

- **Deferred by owner (2026-11-16):** automatic acquisition keeps its current
  conservative format/HDR checks. Explicit Select version choices can attempt
  playback through TorBox or the original file without those format exclusions.
  The owner confirmed both the 1080p 10-bit HEVC and 4K HDR HEVC LOTR test files
  played successfully in Novi, including on mobile. This demonstrates false
  exclusions; it does not establish universal compatibility or verified tone mapping.
- **Keep strict:** movie/episode/cut identity, saved hash/path/size, provider/account
  access, readiness, explicit source exclusions and applicable language preferences.
  Source identity must never be relaxed to improve format compatibility.
- **Future ranking:** favor likely smooth direct playback first, then promising
  provider-streaming alternatives. MKV, 10-bit, 4K and HDR filename tags should not
  alone permanently exclude a source when a compatible delivery path is available.
  Retain deliberate user quality/HDR preferences rather than silently changing cuts.
- **Bound attempts:** try a small configurable number of candidates within a time
  budget, staying in the requested edition and preserving resume identity. Prefer
  cached/reused torrents; do not fan out speculative imports or conversion requests.
  Manual playback remains an exact-file choice without automatic substitution.
- **Evaluate output:** inspect the stream TorBox actually supplies, distinguish
  source metadata from output metadata, estimate device support and confirm actual
  browser startup/sustained playback. The current bounded H.264/AAC inspection is
  not complete bit-depth, profile, resolution or HDR/tone-mapping verification.
- **Remember evidence:** scope successes/failures to account/provider, exact file
  identity, device capability/profile version and delivery method. Expire/invalidate
  stale evidence. A TorBox-converted success must not certify the original file for
  direct playback, another device, or an unrelated encoding/cut.
- **Failure policy:** distinguish genuine unsupported decoding/audio/HDR/delivery
  formats from expired links, provider outages and rate limits. Retry transient
  failures with bounded backoff; do not mark the file permanently incompatible.
  Browser capability estimates and filename hints are not definitive playback proof.
- **Acceptance:** compare automatic startup success, time to first frame, buffering,
  conversion cost and provider requests against the current policy. Include the
  owner's successful files, unsupported audio, HDR on SDR displays, stale links,
  device changes, unavailable provider streaming and same-edition fallback.

### Wikipedia-assisted alternate movie edition discovery

- **Deferred by owner (2026-11-16):** focus on users manually saving versions they
  care about. Do not populate edition choices from external discovery or built-in
  franchise assumptions for now. Select version is offered only when a movie or the
  selected episode has saved file mappings. A saved standard-cut encoding or an
  edition-unspecified file still provides a useful exact-file choice.
- **Goal:** identify released Extended, Director's, Assembly, Final, Ultimate and
  other cuts before a user manually saves a source. Existence is separate from
  saved mappings, torrent availability and verified playback compatibility.
- **Free discovery source:** use Wikipedia's
  [Alternative versions of films category](https://en.wikipedia.org/wiki/Category:Alternative_versions_of_films)
  as a candidate seed through the
  [categorymembers API](https://www.mediawiki.org/wiki/API:Categorymembers).
  Supplement it with on-demand movie-article checks and related edition pages;
  category membership is neither complete nor proof of a released alternate cut.
  It also includes fan edits, color/3D variants and other unrelated version types.
- **Identity:** match exact movie IDs, using Wikidata's
  [IMDb identifier](https://www.wikidata.org/wiki/Property:P345) where available,
  then verify title/year. Edition-specific articles and redirects may refer back
  to the parent movie; do not attach a remake or a different film by name alone.
- **Evidence:** extract explicit statements about released cuts with a supporting
  article section/reference. Merely finding the words "extended edition" is not
  enough: reject mentions of unreleased, proposed or nonexistent cuts, deleted
  scenes alone, collection packaging and fan edits unless supported separately.
  Use runtime as supporting evidence only; a director's cut can be shorter.
- **Registry:** persist movie ID, stable cut ID/display name, source URL, page ID,
  revision ID, evidence, review/confidence state and last-checked time. Automate
  strong matches only after measuring extraction accuracy; queue ambiguous ones
  for review. Keep administrator corrections authoritative. Missing information
  means unknown, never "no alternate editions exist".
- **Refresh:** periodically refresh category membership and changed source pages;
  cache per-title checks and use bounded retries/backoff. Follow Wikimedia API
  usage and content attribution/licensing requirements. Never scan Wikipedia or
  indexers on every title render, and never require Wikipedia for playback.
- **Future viewer behavior:** confirmed editions could be offered alongside saved
  files in Select version, with
  automatic same-cut acquisition when no manual source exists. Possible editions
  remain internal candidates until confirmed. Manually saved sources still take
  priority within an edition; Preferred Edition alone controls ordinary Watch.
- **Acceptance:** pilot the six LOTR/Hobbit films, multiple Blade Runner cuts,
  shorter director's cuts, unreleased-version mentions, redirects, remakes and
  negative controls. Measure false positives and missed cuts. No free source is
  assumed to provide an exhaustive global list. Expand the fixed edition taxonomy
  before storing multiple distinct cuts under a single "director's cut" label.
- **Other sources:** EIDR distinguishes creative edits, but public known-ID lookup
  is different from automated search/traversal; verify access and linked-record
  coverage before integration. TMDB/OMDb general metadata and IMDb's free datasets
  do not currently establish a complete alternate-edition feed. Movie-Censorship
  comparisons can support reviewed assertions; no supported API has been verified.
  See [edition discovery research](movie-edition-discovery.md) for provider links
  and [saved media versions](saved-media-versions.md) for acquisition rules.

### Local profiles and Supabase portability

- The pre-Supabase localStorage profiles (`modules/accounts/client.ts`,
  `model.ts`, `app/settings/account-settings.tsx`) are kept by owner decision
  for now; they are not real portability.
- Auth is the real Supabase lock-in. To keep a pivot possible, put auth behind a
  small interface around `getNoviUser()`. A household "who's watching" picker
  could reuse the profile UI.
