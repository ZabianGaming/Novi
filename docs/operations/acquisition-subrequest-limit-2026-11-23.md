# TV playback errors from the Workers request limits (2026-11-23)

Investigation of two TV overlay errors on production (`novi`) while starting
episodes of series 364412 that were not yet in the TorBox account:

| Local time (ET) | UTC | Episode | TV message |
|---|---|---|---|
| 8:34 pm | 01:34:20 | S1E4 | "Acquisition storage is temporarily unavailable. Retry shortly." |
| 8:37 pm | 01:37:11 | S4E4 | "Request failed" |

Both were recorded as `tv.playback_start_failed` (status 503) in
`novi_error_reports`. Retrying worked both times (01:34:58, 01:38:15).

## Cause: one acquisition request exceeded Workers Free limits

Hosted Novi runs on Workers Free: **50 outgoing subrequests** per request, and a
small CPU and 128 MB memory budget. Cloudflare's invocation analytics show both
failing `POST player&op=acquire` requests ending at **exactly 50 subrequests**:

| Start (UTC) | Outcome | Subrequests | CPU | Wall |
|---|---|---|---|---|
| 01:34:10 | handled 503 | 50 | 916 ms | 9.8 s |
| 01:34:58 | ok (preparing) | 46 | 481 ms | 6.9 s |
| 01:37:03 | `exceededResources` | 50 | 723 ms | 7.9 s |
| 01:38:15 | ok (preparing) | 46 | 849 ms | 4.9 s |

Supabase logged no failed request in the window. In both failures the last
request that reached Supabase was `novi_list_search_profiles`; the next one in a
successful run, `novi_save_playback_versions`, never arrived, and neither did the
diagnostic trace (`novi_append_activity`). The Worker itself refused them.

Where a cold acquisition spends its budget (01:34:10 attempt):

- About 32 Supabase calls: `auth/v1/user` twice, devices, settings and search
  profiles read twice each, playback versions twice, saved versions, file
  references, curated lookup, and **14 indexer-cache RPCs** (claim plus finish for
  each of 7 providers).
- About 18 more: indexer searches, the TorBox account listing, cache check and
  `createtorrent`.

A warm indexer cache (the retries) skips most `finish` calls and lands at 46,
which is why retrying succeeded. Any cold search is at the limit.

### Why the messages differed

- **8:34 pm.** The 51st call was `saveVersions`, whose `catch` turns *any* error,
  including Cloudflare's "Too many subrequests", into `VersionStorageError`
  (`modules/acquisition/version-store.ts`). The route maps that to "Acquisition
  storage is temporarily unavailable" (`modules/acquisition/transient-errors.ts`).
  Storage was healthy.
- **8:37 pm.** Cloudflare terminated the invocation (`exceededResources`) and
  answered with its own non-JSON 503 page. The TV's `request()` helper in
  `installer/webos/standalone/launcher.js` falls back to its generic
  "Request failed" when the body has no `detail`.

### Follow-on kills the TV did not report

Five more requests ended in `exceededResources` between 01:37:25 and 01:38:28:
the user's retries and the TV's 3-second polls of the preparing download. Each
died about 2 s in, using only 13–15 subrequests and 17–35 ms CPU, right after
`novi_torbox_file_references`, while fetching the TorBox account listing.
That listing is currently **4.3 MB (353 torrents, 5,278 files)**, fetched with
`bypass_cache` and parsed in full on every acquire and every poll, sometimes
more than once per request. Concurrent requests in one isolate share 128 MB
and the CPU budget, so overlapping polls and retries are the most likely trigger.
Cloudflare does not say whether CPU or memory was exceeded. The TV reports one
error per code and title per launch, so these did not appear in Diagnostics.

## Prevention

Status (2026-11-25): items 1–3 are implemented and released to preview. Item 4 is
declined: hosted Novi stays on Workers Free. Mitigations are still open.
`tests/acquisition-subrequest-budget.test.mjs` keeps the savings from regressing.

- **1. Batched indexer cache:** two round trips per search instead of 14. Needs
  migration `202611250001_indexer_search_batches.sql`.
- **1. Reads done once per request:** saved playback versions, search profiles
  and the conservative-format setting. The TV's Supabase account lookup is also
  reused for the streaming profile instead of calling `auth/v1/user` again.
  Together that saves 4 more.
- **2. Shared TorBox account listing:** on hosted Workers, playback lookups in one
  isolate share a listing started up to 20 s earlier, including one still in
  flight. Adding or editing a torrent discards it, and AirLock, admin and library
  flows still read fresh. Local servers always read fresh.
- **3. Cheap polls:** polling a `jobId` that TorBox has not listed yet answers
  `missing` instead of downloading the whole account. The web player re-acquires
  after three misses, and the TV keeps polling.

Expected cold TV acquisition with 7 indexers: about 34 subrequests, down from 50.
Growth of the listing itself is handled by the weekly "Remove unused TorBox
downloads" task and by verifying backups without adding them (see
[scheduled maintenance](scheduled-maintenance.md)). Torrents added before
2026-11-25 are not removed automatically.

Not done: matching still scans every torrent in the listing, about 20 ms per pass
locally. A title pre-check is not safe with the current identity rules.

The original plan:

1. **Cut subrequests per acquisition.**
   - Batch the indexer search cache: one claim RPC and one finish RPC for all
     providers, saving about 12 calls.
   - Read each value once per request: `auth/v1/user`, devices, search profiles,
     `playback.architecture.settings` and playback versions. That saves about 5.
   - Add a test that counts the outgoing calls of a cold acquisition, as
     `tests/related-movies-budget.test.mjs` does for related movies, with a
     ceiling of about 35.
2. **Stop parsing the whole TorBox account on every request.** Look up the hash
   with `torrents/mylist?id=` or `checkcached`, or cache a compact
   hash → torrent/file index briefly. At minimum, parse it once per request.
   The listing grows as more titles are watched.
3. **Make polling cheap.** A `jobId` poll should check only that job
   (`mylist?id=`), not re-run discovery and account matching.
4. **Consider Workers Paid.** Its subrequest, CPU and memory headroom is much
   larger (check Cloudflare's current limits). It removes the cliff while 1–3
   land; 1–3 still matter for speed and cost.

## Mitigation when it still happens

- **Do not report a budget failure as a storage outage.** Catch the Workers
  "Too many subrequests" error separately and return a specific problem such as
  `acquisition_budget_exceeded` ("Novi needed more steps than one request allows.
  Retrying…"). Also stop pointing users at the migration in
  `VersionStorageError`.
- **Retry once automatically on the TV.** A retry warms the indexer cache, and
  both retries here worked. Retry a 503 or a non-JSON 5xx once after about 2 s
  before showing an error.
- **Clearer generic text.** If a non-JSON 5xx still reaches the overlay, say
  "Novi's server stopped this request (HTTP 503). Try again in a moment."
  instead of "Request failed", and include `status`/`code` in the report.
- **Record budget failures on the server.** Report `acquisition.budget_exceeded`
  and `acquisition.terminated` to `novi_error_reports` with the stage reached and
  the subrequest count, so they show in Diagnostics without Cloudflare analytics.
  An outgoing-call counter in the request context would supply both.
- **Optional:** enable Worker logs (`observability.logs`) with sampling, so the
  next incident shows exceptions directly. Logs were off for this one.

## How this was traced

- `novi_error_reports` and `novi_activity_records` (production server ID) for
  the TV reports and the watch traces.
- Supabase Management API logs (`/analytics/endpoints/logs`) for every PostgREST
  and RPC call in the window.
- Cloudflare GraphQL `workersInvocationsAdaptive` per second, with subrequests,
  CPU, wall time and status. It is sampled, so not every request appears.
