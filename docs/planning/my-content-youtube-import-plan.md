# My Content YouTube import plan

Development plan for [issue #40](https://github.com/ZabianGaming/Novi/issues/40).

## Desktop workflow

Add **Import videos** next to **New collection** on the desktop My Content
home, using the same administrator controls and dialog patterns. Paste one
YouTube video link per line, select existing collections or create a new one
in the dialog, optionally enable **Save to AirLock**, then start the import.
The collection and AirLock choices
apply to every link in the batch. Validate each line before submission and
collapse equivalent links by YouTube video ID. Start with a limit of 10 unique
links per batch. Accept links that identify a single video and strip tracking,
timestamps and playlist context when building the canonical watch URL.

| Collections selected | Save to AirLock | Result |
| --- | --- | --- |
| One or more | On | Save the ready download to AirLock and add its video to each selected collection. |
| One or more | Off | Add the video to each selected collection while TorBox has the download. Explain that TorBox may expire it. |
| None | On | Save to AirLock and show the video in **View all content**. |
| None | Off | Ask the admin to choose a destination. |

Show progress and errors per video in a compact recent-imports panel on My
Content. Keep the batch visible after closing the dialog or reloading. Offer
**Retry** on failed items or destinations and refresh the library when videos
are added. Use the existing dialog's keyboard and focus behavior, announce
status changes without moving focus, and keep the import controls in the
desktop layout. Imported videos use the existing collection UI on desktop,
mobile and TV.

## Implementation

### 1. Confirm the TorBox contract

- Test one small, authorized video on a disposable TorBox account or with a
  clearly identified test item. Confirm the create response, duplicate behavior,
  status transitions, file IDs, `original_url`, and playback of a ready download
  outside AirLock. Check how an expired download appears in the listing. Capture
  sanitized fixtures for these responses.
- Add `createWebDownload` to `TorBoxClient` using the form-encoded
  `webdl/createwebdownload` endpoint and reuse the existing web list and lookup
  methods. Add a web AirLock method using `webdl/editwebdownload` with `webdl_id`
  and `airlocked`. Verify that an AirLock-only edit preserves the download's name
  and tags. Reuse the quota lookup and confirm the save with a fresh provider read
  before reporting success. Handle missing allowance, stale metadata, and `429`
  responses. TorBox documents a 60-per-hour create limit per token. [Web download guide](https://api-docs.torbox.app/docs/web-downloads), [Edit Web Download Item](https://api-docs.torbox.app/operations/edit_web_download_item).

The provider adapter and shared YouTube parser are implemented. A live probe
using [Blender's CC BY sample](https://www.youtube.com/watch?v=YE7VzlLtp-4)
confirmed that TorBox returned a web download ID, reported a ready file with the
original YouTube URL, and generated a stream link before AirLock. The account
listing lagged behind the per-ID lookup. TorBox accepted an AirLock edit, but
the probe did not observe the flag change before cleanup. Confirm an AirLock
save on a tagged test item and verify duplicate and expiry behavior during the
workflow acceptance test. If TorBox accepts an edit and the listing is still
stale, keep the item pending and poll before issuing another edit.

### 2. Run imports independently of the browser

- Add administrator-only start, status and retry routes under
  `/api/v1/my-content/imports`. Validate size, strict HTTPS YouTube hosts and
  video IDs, and current-server collection IDs before contacting TorBox. Send
  only canonical watch URLs to TorBox and keep credentials server-side. Keep
  job status and error responses free of credentials and signed playback URLs.
- Use an additive Supabase migration for server-scoped import batches and items,
  with service-role access, the requesting admin, canonical video IDs,
  destinations, provider IDs, and per-stage results. Use request idempotency
  keys and coordinate concurrent submissions for the same video. Keep preview
  jobs and data scoped to the preview server ID.
- Use a Cloudflare Workflow with a stable instance ID per batch as the initial
  design. Verify the named entry point and environment bindings through the
  existing Worker build and deployment before wiring the UI. Hydrate Novi's
  provider configuration in the Workflow context. Use bounded batches,
  independent per-item progress, and durable sleeps between status checks.
  Reconcile an accepted database job with a failed or ambiguous Workflow start
  using the same ID. The browser reads status while the Workflow advances it.
  [Cloudflare Workflow sleeps and retries](https://developers.cloudflare.com/workflows/build/sleeping-and-retrying/).
- Reuse a matching TorBox download when available. Persist its ID before waiting
  for a ready video file. If create times out after TorBox may have accepted it,
  reconcile against a fresh listing by canonical video ID before any retry. If
  the match remains ambiguous, stop that item with a recoverable status. Handle
  missing and ambiguous playable files without guessing. Bound polling and retry
  transient errors with backoff. Record AirLock and collection results separately
  so a failed destination can be retried without repeating successful writes.
  Append collection entries via `changeCollectionItems` to preserve ordering,
  concurrent edits and duplicate protection. Refresh the My Content cache so
  finalized imports appear promptly across Worker isolates.

The backend exposes `POST /api/v1/my-content/imports` with `id` (a client-generated
UUID), `links`, `collectionIds`, `saveToAirLock`, and an optional `newCollectionName`.
A new collection and the import batch are created in one transaction. Reuse the same ID when
retrying a submission whose response was lost. `GET /api/v1/my-content/imports`
lists recent jobs, `GET /api/v1/my-content/imports/{id}` also returns the Workflow
state, and `POST /api/v1/my-content/imports/{id}/retry` resumes incomplete work.
The admin can refresh the library with `GET /api/v1/my-content?refresh=imports`
after destination updates. An uncertain TorBox submission is reconciled on
retry without sending a second create request. The desktop dialog and recent
imports panel use these endpoints. Collection-only imports require a current
collection membership and a ready TorBox file for listing and playback.

### 3. Make collection-only imports playable

- `myContentItems` in `modules/my-content/library.ts` currently lists only
  ready AirLocked downloads. `resolveWebPlayback` in
  `modules/playback/watch-props.ts` applies the same AirLock gate. Use a shared
  eligibility rule for listing and playback that accepts ready AirLocked videos
  plus ready files that Novi imported into a collection on this server. Check the
  same eligibility in desktop and TV playback delivery entry points. Keep the
  existing `web:<downloadId>:<fileId>` identity for progress and memberships.
- Store the minimal imported-file provenance by server and TorBox file ID. A
  collection-only file appears in its selected collections and in **View all
  content** while it belongs to at least one collection and is available from
  TorBox. Removing its last membership removes its Novi playback eligibility
  unless it is in AirLock. Other unsaved TorBox downloads remain outside My
  Content. When an imported download expires, use existing missing-video
  behavior so an admin can identify and remove the unavailable entry. If job or
  import metadata needs scheduled pruning, use a `MaintenanceTask`.

### 4. Reuse the existing thumbnail path

- `modules/my-content/thumbnails.ts` already extracts YouTube IDs from
  `youtu.be`, watch, Shorts, live and embed links and builds a fixed
  `i.ytimg.com` thumbnail URL. The library passes it as `imageUrl` to collection
  cards. A public YouTube sample returned HTTP 200 with `image/jpeg` in a direct
  check. Another sample returned HTTP 404, so keep the existing title fallback.
- Extract a shared YouTube ID parser for the importer and thumbnail resolver.
  Prefer the known import ID when TorBox omits or rewrites `original_url`, and
  retain source-URL derivation for pre-existing videos. Keep Google Drive
  thumbnails and collection poster and wallpaper overrides. The first version
  can use the existing CDN URL without a YouTube API key or image storage.

## Acceptance checks

- Import a mixed batch and verify equivalent links collapse, invalid lines are
  identified before submission, and one provider failure leaves other items free
  to finish. Close the page mid-download and confirm the job continues and its
  status is visible on return.
- Cover every destination combination, including repeated submits, retry after
  partial success, a collection deleted mid-import, quota exhaustion, provider
  cooldown, and a create response lost after acceptance.
- On preview, play AirLocked and collection-only videos on desktop and TV.
  Verify thumbnails, resume, expiry and last-membership removal. Verify a direct
  playback request for an unrelated unsaved TorBox file cannot expose that file.
  Existing AirLock and Drive videos should keep displaying and playing as before.
- Add focused parser, TorBox client, route, job recovery, collection and playback
  tests. Test migration constraints and server scoping in PGlite, then apply the
  additive migration after pushing and before preview deployment. Verify the
  compiled Worker can run an import to completion with the page closed and use
  an isolated provider account or known test items when validating preview.
