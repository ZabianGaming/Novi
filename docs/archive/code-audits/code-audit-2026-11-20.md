# Novi code audit (2026-11-20)

**Status: complete (2026-11-25).** Every finding is fixed on `code-audit-2026-11-20`
except A.5 and D.2, which the owner kept as they are (admin management behaviour).

Scope: the five feature merges into `main` since the previous audit
([2026-11-13](code-audit-2026-11-13.md), merged as `068f333`):

| Merge | Branch | Size |
|---|---|---|
| `c384ccc` | `airlock-custom-content` (My Content, collections, artwork, TV overlay) | 90 files, +6.3k |
| `f54f4dc` | `subtitle-finding-improvements` (#21: Supabase cache, Try another subtitle) | 20 files, +1.1k |
| `cda8fee` | `tv-watch-progress` (#25, #26: TV exit saves, Continue Watching refresh) | 7 files, +0.1k |
| `5bd7ce4` | `error-logging` (#18: error reports, hosted Logs) | 42 files, +1.3k |
| `0ce9bba` | `feature/maintenance-system` (#28: scheduled maintenance, two new tasks) | 48 files, +1.8k |

The saved-media-versions work (#27) landed in the same range and was reviewed where the
maintenance tasks depend on it. Review emphasis: anything that deletes data, shared-database
behaviour (preview and production share one Supabase project), auth, and concurrency.

Baseline at audit time (`0ce9bba`):

| Check | Result |
|---|---|
| `npx tsc --noEmit` | passes |
| `npm run lint` | passes, 0 problems |
| `npm test` | 1,663 tests, all pass |

Overall: the new code is careful. Destructive SQL is bounded, idempotent, server-scoped and
rechecked under locks; leases are fenced; previews never run maintenance or pruning; new
tables revoke `anon`/`authenticated`; every new admin route checks `isAdmin`; signed artwork
uses a derived HMAC key and constant-time comparison. No critical or high-severity issues
were found. The findings below are robustness and hardening items.

Rules for the executing model: same as the previous audit (read `AGENTS.md`, feature branch,
`npx tsc --noEmit && npm run lint && npm test` after each WP, one changelog entry per WP).
Items marked **OWNER DECISION** need the owner's confirmation first. SQL changes go in a new
reviewed migration that the owner applies manually (the database is shared).

---

## WP-A: Scheduled maintenance and the My Content cleanup

### A.1 (medium) The cleanup's keep-list is the filtered display list

**Done 2026-11-20:** `myContentRetentionKeys` in `modules/my-content/library.ts` drives both cleanups.

- **Where:** `modules/maintenance/my-content-cleanup.ts:27-32` (`listing()`), which uses
  `myContentItems()` in `modules/my-content/library.ts:38-46`; the older page-load path in
  `library.ts:65` does the same.
- **Problem:** `p_keep` is every video currently *shown* in My Content, not every file
  TorBox listed. `myContentItems` drops downloads that are not `airlocked && ready`, files
  that fail `isMyContentVideo`, and `normalizeDownload` drops files marked `infected` or
  missing names. A download that is briefly not "ready" (TorBox state change, re-check), or a
  list response that omits `files` for a record, makes `novi_maintain_custom_videos` delete
  that video's runtimes, every user's watch progress and (if no collection lists it) its
  stored names. The listing-completeness guard in `TorBoxClient.listAccount` protects
  against truncated pages but not against this.
- **Change:** build the keep-list from the raw `listWebDownloads()` result: every
  `${download.id}:${file.id}` for every listed web download, regardless of `ready`,
  `airlocked` or media type. Skip the run (`outcome: "skipped"`) if any listed airlocked
  download has an empty `files` array. Apply the same keep-list to `pruneVideoDurations` in
  `listMyContent`.
- **Verify:** add a test to `tests/scheduled-maintenance.test.mjs` (or the My Content cleanup
  test) where one download is `ready: false` and one has `files: []`; neither may be removed.

### A.2 (low) One task's storage error stops the whole sweep

**Done 2026-11-25:** each task's storage step is caught. The task is reported as `storage` (with `maintenance.storage_failed`) and the sweep continues; Run now answers 503.


- **Where:** `modules/maintenance/runner.ts:46-53`.
- **Problem:** `adopt`, `claim` and `finish` errors propagate out of the `for` loop, so a
  failure on the first task (e.g. a missing function from a not-yet-applied migration such as
  `202611180001`) skips every later task in that sweep.
- **Change:** wrap each task's iteration in `try/catch`; on a `MaintenanceStorageError` push
  `{ ran: false, reason: "storage" }` (extend the outcome union) and continue. Keep the
  initial `store.list()` failure fatal.
- **Verify:** test with a fake store whose `claim` throws for the first task only.

### A.3 (low) A Run now resets the local continuation flag

**Done 2026-11-25:** `nextContinuationPending`: any partial run sets the flag; only a sweep clears it.


- **Where:** `modules/maintenance/trigger.ts:31`.
- **Problem:** `continuationPending` is recomputed from whichever run finished last. A forced
  run that completes sets it to `false` while a scheduled sweep still has a `partial` task, so
  the local tick stops continuing that task outside the window until the next window.
- **Change:** only update `continuationPending` from sweeps (`!options.force`), or set it to
  `true` from any partial outcome and clear it only from a sweep.

### A.4 (low) Batch RPCs ignore the abort signal

**Done 2026-11-25:** the three batch sources take the signal and call `.abortSignal(signal)`.


- **Where:** the `retire`, `prune` and `removeMissing` sources in
  `superseded-picks.ts`, `orphaned-saved-sources.ts`, `my-content-cleanup.ts`.
- **Problem:** the batch `signal` is checked only after the TorBox listing; the Supabase RPC
  is not aborted when the deadline passes. With 120 s leases and a 25 s Worker budget this is
  safe today, but nothing enforces "a batch never outlives its lease".
- **Change:** pass the signal through (`client.rpc(...).abortSignal(signal)`), and add the
  signal to the `MyContentCleanupSources`/`*Sources` method signatures.

### A.5 (low, OWNER DECISION) My Content records are not scoped to a TorBox account

**Decided 2026-11-25: keep as is.** Account changes are rare, and the owner treats this as admin management behaviour.


- **Where:** `novi_custom_video_durations`, `novi_custom_watch_progress`,
  `novi_custom_videos` (keyed by `server_id` only).
- **Problem:** if the server's TorBox API key is changed to another account, the next cleanup
  sees none of the old web download IDs and deletes all runtimes, progress and names for
  them. Saved versions avoid this with `account_scope`.
- **Options:** accept (account changes are rare and old IDs are meaningless on the new
  account), or have the task skip when the account scope differs from the one recorded at the
  last successful run (store it in `last_result`).

---

## WP-B: Error reports

### B.1 (low-medium) The per-device limit uses a client-chosen device ID

**Done 2026-11-23:** migration `202611230001_error_report_user_limit.sql` adds a cap of 200 app reports per user per hour, under one lock per user. Applied 2026-11-23 with `npm run db:migrate`.


- **Where:** `app/api/v1/diagnostics/errors/route.ts:20` and `novi_report_error` in
  `supabase/migrations/202611160001_error_reports.sql` (the `recent >= 50` check).
- **Problem:** the hourly cap of 50 app reports is per `(device_id, user_id)`, and the client
  supplies `deviceId` freely. A signed-in client that rotates it gets a fresh budget each time,
  up to 10 reports (each with up to 8 KB of `detail`) per request.
- **Change (new migration):** also cap app reports per `user_id` per hour (e.g. 200) in
  `novi_report_error`, under an advisory lock on the user. Keep the per-device cap.
- **Verify:** extend `tests/error-reports.test.mjs` (PGlite) with rotating device IDs.

### B.2 (low) Raw error messages are stored without redaction

**Done 2026-11-23:** `redactLinks` in `normalizeErrorReport`.


- **Where:** `normalizeErrorReport` in `modules/observability/error-reports.ts:52`;
  `app/client-errors.ts:84` (crash hooks) sends `event.message` verbatim.
- **Problem:** `detail` is sanitized (`sanitizeActivityDetail`), but `message` is not. Browser
  and TV error messages can quote URLs, including signed artwork links (`?sig=`), TorBox CDN
  links or download tickets.
- **Change:** in `normalizeErrorReport`, strip query strings and fragments from any URL in
  `message` and `subject` (e.g. replace `/(https?:\/\/[^\s?#]+)[?#]\S*/g` with `$1?…`).

### B.3 (low) The summary's per-day counts ignore the category

**Done 2026-11-23:** included in the B.1 migration.


- **Where:** `novi_error_report_summary`, the inner `days` subquery.
- **Problem:** the outer query groups by `(code, category)` but the day totals filter only by
  `code`, so a code reported under two categories shows the combined daily counts on both
  rows. Add `and d.category = r.category` in the next error-report migration.

### B.4 (low) The web outbox sends one batch per page load and can race between tabs

**Done 2026-11-25:** each queued report has a local id, sent reports are removed by id, and a flush sends up to two batches of 10. Ids are not sent.


- **Where:** `app/client-errors.ts:61`.
- **Problem:** only the first 10 queued reports are sent per flush, and the remainder wait for
  the next visit. Two tabs flushing at once both read the same outbox and both remove
  `batch.length` entries, so the second can drop reports it never sent.
- **Change:** after a successful send, remove the sent reports by identity (e.g. give each a
  random `id`) instead of by count, and loop while the outbox is non-empty (max 2 batches).

### B.5 (low) Reporting adds latency on failure paths

**Done 2026-11-25:** in Worker requests, `reportFailure` hands the write to `ctx.waitUntil` (`withRequestLifetime` in `worker/index.ts`). Elsewhere the 1.5 s bounded await stays. The hosted store reuses one Supabase client per configuration.


- **Where:** `reportFailure` awaited inside `TorBoxClient.call` (`modules/torbox/client.ts`),
  `requestDownloadSource`, the subtitle route and the TV handler.
- **Problem:** each report can wait up to 1.5 s and creates a new Supabase client. On an
  outage this slows every failing request, including retries in `torboxInput`.
- **Change:** in Workers, hand the report to `ctx.waitUntil` when an execution context is
  available (see `getRuntimeBindings`); otherwise keep the bounded await. Reuse one client per
  isolate in `supabaseErrorReports`.

---

## WP-C: My Content collections

### C.1 (low-medium) Collection item changes can lose concurrent edits

**Done 2026-11-20:** writes match `updated_at`, reapply on conflict (3 attempts), then 409 `collection_conflict`.

- **Where:** `modules/my-content/collections.ts:145-162` (`changeCollectionItems`,
  `removeFromAllCollections`).
- **Problem:** both read the row, compute a new `items` array and write it back with no
  version check. Two admin actions at the same time (two tabs, or "remove from all
  collections" while adding videos) silently drop one change.
- **Change:** make the update conditional (`.eq("updated_at", row.updated_at)`) and retry
  once on zero rows, or move the change into an RPC that takes the existing
  `novi-custom-collections:<server>` advisory lock.

### C.2 (low) One invalid stored item empties the whole collection on the next write

**Done 2026-11-20:** stored items are read one at a time; unreadable entries are written back untouched.

- **Where:** `mapRow`, `collections.ts:73`.
- **Problem:** `parseCollectionInput` is all-or-nothing, so any unexpected stored entry makes
  `mapRow` return `items: []`. A later `changeCollectionItems` then writes that empty list
  back, deleting the collection's contents.
- **Change:** parse stored items one by one and keep the valid ones; never write back a list
  derived from a row that failed to parse.

---

## WP-D: Playback and subtitles

### D.1 (low) `manualPlayback` relaxes playback guards on the client's word

**Done 2026-11-25:** `savedManualSourceAllowed` (`modules/playback/manual-source.ts`) honours the flag only for a saved version of the same title and file. Otherwise the normal guards apply. A storage outage answers 503 `saved_version_unavailable`.


- **Where:** `app/api/v1/items/[itemId]/playback-info/route.ts:45`.
- **Problem:** any client can send `manualPlayback: true` with a `sourceId` to skip the HDR
  check and provider-output verification. It cannot reach content it could not otherwise
  play, so this is not an access issue, but it bypasses the device-compatibility guards that
  protect against unplayable streams.
- **Change:** honour `manualPlayback` only when the source matches a saved manual version for
  that title (`listSavedMedia`, as `app/api/v1/playback/resume/route.ts:66` already does);
  otherwise treat it as `false`.

### D.2 (low, OWNER DECISION) "Try another subtitle" changes the shared choice for everyone

**Decided 2026-11-25: keep as is.** The shared choice is the intended admin management behaviour.


- **Where:** `app/api/v1/subtitles/english/route.ts` (`POST`).
- **Behaviour:** any signed-in user's "Try another subtitle" replaces the saved subtitle for
  that file for all users, on preview and production (the cache is deliberately shared). This
  matches the design in issue #21; record it here so it is a conscious choice. If it should
  change: limit POST to admins, or keep per-user overrides.

---

## Areas reviewed with no findings

- Maintenance leases, fenced finish, window/DST arithmetic (`schedule.ts`) and the preview
  guard in `config.ts`.
- `novi_retire_superseded_curated_picks` and `novi_prune_orphaned_saved_media_torrents`:
  bounded, rechecked under locks; `for share` on supporting mappings serialises against the
  plain-table edits and deletes in `saved-media-store.ts`.
- TorBox listing completeness (`listAccount` throws rather than returning a partial list) and
  the web-download additions.
- Signed artwork (`artwork-urls.ts`), artwork upload size and type checks.
- TV exit saves (`player.js` keepalive fallback, `whenSaved`) and the My Content player path.
- Indexer search cache leases and pruning gate.

## Priority summary

| Item | Impact | Effort | Do first? |
|---|---|---|---|
| A.1 keep-list | deletes users' progress on a transient TorBox state | low | yes |
| C.1, C.2 collections | lost admin edits | low | yes |
| B.1, B.2 error reports | noise budget, possible link leakage into logs | low (needs migration) | next |
| A.2–A.4 runner | resilience | low | any time |
| B.3–B.5, D.1 | correctness and polish | low | any time |
| A.5, D.2 | owner decisions | — | kept as is |

All rows are done (2026-11-20 to 2026-11-25).
