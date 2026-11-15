# Future improvements

Known follow-ups that were found or deliberately deferred during the
[2026-11-13 code audit](code-audit-2026-11-13.md) cleanup. Each entry says what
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

### Local profiles and Supabase portability

- The pre-Supabase localStorage profiles (`modules/accounts/client.ts`,
  `model.ts`, `app/settings/account-settings.tsx`) are kept by owner decision
  for now; they are not real portability.
- Auth is the real Supabase lock-in. To keep a pivot possible, put auth behind a
  small interface around `getNoviUser()`. A household "who's watching" picker
  could reuse the profile UI.
