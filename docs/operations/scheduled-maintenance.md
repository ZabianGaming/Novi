# Scheduled maintenance (issue #28)

A reusable home for deferred database housekeeping. Each task declares what it
does and how often; one shared runner decides when it is due, prevents overlap,
records the outcome and retries failures. Settings › Maintenance › Scheduled
maintenance shows overall status, the window and the next run, then one row per
task with its status, schedule and Run now. Clicking a row opens its description,
last result and diagnostics. Run history lists recent finished runs.

## Policy

**All future scheduled or repeatable maintenance uses this framework.** Do not
add a separate cron, scheduler, page-load or request-time cleanup, or
task-specific "last run" table. Implement a `MaintenanceTask` and list it in
`MAINTENANCE_TASKS` (see [Adding a task](#adding-a-task)). This applies to
deferred housekeeping: removing obsolete or superseded records, duplicate
cleanup, and pruning built-up data. Recorded in
[ADR 0002](../../architecture/decisions/0002-scheduled-maintenance.md).

Work that must run every few seconds or minutes to keep Novi operating
(acquisition ticks, session expiry, event dispatch) stays in the task framework
(`modules/tasks`) and [cloud maintenance](cloud-maintenance.md).

Every maintenance task must:

- run one bounded, idempotent batch per call and recheck eligibility in each batch;
- skip (change nothing) when its inputs are incomplete or failed;
- scope every read and write to the current server;
- ship any database change as a reviewed, manual migration;
- never run on a preview that shares the production database (the framework
  enforces this; do not add per-task overrides).

This is separate from the operational sweep in
[cloud maintenance](cloud-maintenance.md) (session expiry, event dispatch),
which stays disabled on hosted Workers.

## Rules

- **Window:** due tasks run between 03:00 and 06:00 America/New_York, following
  daylight saving time. A task is due at the window on the day its interval
  ends; a missed window catches up in the next one. Run now bypasses the window
  and schedule.
- **Durable state:** `novi_maintenance_tasks` in Supabase holds, per server and
  task, last start/finish/success, next due time, status, last result/error,
  consecutive failures, a batch cursor and the lease. Deployments and restarts
  do not reset the schedule.
- **Run history:** a trigger on that table copies each finished run (succeeded,
  skipped or failed, not partial batches) to `novi_maintenance_runs` and keeps the
  last 30 per task (migration `202612290001`). It is informational: a failure to
  record history never affects the task.
- **Batches:** one invocation runs a bounded batch (at most `batchLimit` rows per
  table). When more remains the task is `partial` and continues on the next tick
  (in the window, or at any time for a Run now request). Batches are idempotent
  and recheck eligibility, so a retried or interrupted batch never repeats or
  widens destructive work.
- **Failures:** recorded with the error and the cursor kept; retried after 15
  minutes, doubling to at most 2 hours, inside the window. Never a full interval.
  The last error is also reported to Settings › Diagnostics (`maintenance.failed`).
- **Skipped:** when a task's conditions are not met (for example an empty TorBox
  listing) nothing is changed and it is looked at again in the next window.
- **Storage errors:** if a task's schedule cannot be read or written (for example its
  migration is missing), that task is reported as `storage` and
  `maintenance.storage_failed`. The rest of the sweep still runs. Run now answers 503
  with the storage code.
- **Concurrency:** an atomic, expiring lease per task (`novi_claim_maintenance_task`);
  outcomes are fenced by the lease token (`novi_finish_maintenance_task`). Each
  batch's database call is aborted at the batch deadline, 5 seconds before the lease
  ends, so a batch never outlives its lease.
- **Local continuation:** a partial run keeps the local tick going outside the window.
  Only a scheduled sweep clears this, so a Run now that finishes doesn't stop a
  sweep's unfinished task.

## Triggers

A lightweight periodic trigger only asks "is anything due?"; a 30-day task needs
no 30-day trigger.

| Deployment | Trigger | Enabled |
| --- | --- | --- |
| Production Worker `novi` | Cron Trigger `*/15 7-10 * * *` (UTC; covers 3–6 AM Eastern in EST and EDT) | `NOVI_SCHEDULED_MAINTENANCE_ENABLED=true` in the generated production profile, plus the production server/project pins |
| Preview Worker | none | Never, while it shares the production database; the identity check rejects enabling it |

Both hosted settings come from `build/cloud-profile.ts`, and
`scripts/cloud-artifact.mjs` checks them before every upload.

## Tasks

### Clean obsolete My Content records (`my-content.cleanup`)

Every 30 days. Removes saved runtimes, watch progress and names for videos no
longer in TorBox AirLock. It used to run on page loads (`pruneVideoDurations`,
gated by `novi_prune_custom_video_durations`). The protections are unchanged:

- it needs a complete, successful TorBox listing (the client refuses partial
  ones; any error fails the batch before anything is deleted);
- it never runs on an empty listing;
- it keeps every file TorBox lists, whether or not the download is ready,
  AirLocked or a video, so a download briefly in another state keeps its records
  (`myContentRetentionKeys`; the page-load cleanup uses the same list);
- it skips a listing where an AirLocked or finished download has no files;
- names a collection still lists are kept;
- each batch re-lists TorBox, so a video that returns is kept.

Handover: on first sight, the task adopts the previous cleanup's last run
(`novi_custom_content_upkeep`), so the first deployment does not rerun early.
When a run completes it also stamps that row, so a deployment still using the
page-load cleanup waits another 30 days. The page-load cleanup stays in place
and steps aside only where scheduled maintenance is enabled **and** its migration
exists. Until then, or on the preview, behavior is exactly as before.

### Retire superseded automatic picks (`automatic-picks.retire-superseded`)

Every 30 days. Removes automatic picks (Settings › Saved versions › Automatic
picks; also promoted by playback) once a manual mapping has superseded them, as
chosen by the owner on 2026-11-18:

- **Scope:** automatic picks only. Remembered TorBox file references and
  auto-saved playback versions (including rejection tombstones) are untouched.
- **Superseded:** a movie pick when the movie has a manual mapping in the
  Standard edition (theatrical or unknown) for the configured TorBox account; a
  series pick only when every episode it covers has one. A title mapped only to
  an alternate cut keeps its automatic Standard pick; a partly mapped pack keeps
  its whole pick.
- **Shared packs:** only the superseded title's pick row goes; the torrent is
  removed only once no other title or episode uses it.
- **Never touched:** TorBox downloads, AirLock protection, manual mappings,
  preferences and other servers' picks.
- **Rechecked at deletion:** one database function
  (`novi_retire_superseded_curated_picks`) evaluates eligibility under the
  curation and saved-media locks and share-locks the supporting manual mappings,
  at most 200 picks per batch.
- **No "replaced" marker:** that marker also excludes the torrent from automatic
  search for the title, which would remove the fallback used when a manual file
  is unavailable. If curation or playback later re-adds a superseded pick, the
  next run retires it again.
- Skipped when TorBox is not configured, since manual mappings belong to an account.

### Remove orphaned saved sources (`saved-sources.remove-orphaned`)

Every 30 days, at most 500 records per batch. Removing a manual saved version, or
a whole saved source, deletes its mappings but keeps the saved magnet record
(`novi_saved_media_torrents`), hidden from Settings. This task removes those records:

- **Removed:** a saved source for the configured TorBox account that no saved
  version for any title or episode uses.
- **Kept:** a source still named as a title's default source, sources under other
  TorBox accounts or servers, and every source with at least one mapping (manual
  alternatives you still have saved are never removed).
- **Never touched:** saved versions, preferences, automatic picks, TorBox
  downloads and AirLock.
- **Rechecked at deletion:** `novi_prune_orphaned_saved_media_torrents` runs
  under the saved-media lock that saves also take, and the saved-version foreign
  key refuses deleting a record that still has a mapping.
- Skipped when TorBox is not configured, since saved sources belong to an account.

### Find long-term packs (`packs.catch-up`)

Every night, at most 10 seasons. After an episode starts, the background pack
finder (`PackConsolidationWorkflow`, issue #38) looks for a complete-series,
multi-season, season or partial-season pack for that season. Each attempt is
recorded in `novi_pack_requests` (migration 202612210001). This task restarts
the finder for seasons worth another try (`novi_claim_due_pack_requests`):

- **Unfinished:** a run that never recorded an outcome, after a day.
- **Weekly:** shows still airing, and seasons where no pack was found yet. A
  partial pack can later be replaced by a complete one.
- **Monthly:** ended shows with no whole-series pack yet.
- **Settled:** a whole-series pack is in place, or an ended show is already
  covered.
- **Housekeeping:** records idle for 180 days are forgotten. Requests from
  another TorBox account are left alone.
- The task only starts Workflows. Searching, adding and adopting happen in the
  Workflow, one invocation per step. Workflow IDs allow one run per show and
  season per day, so a season played the same day is not searched twice.
- Skipped when TorBox is not configured.

### Find links for Watchlists and playlists (`links.lists`)

Every night, at most 80 titles in batches of 8. Saves a link ahead of time for
what people are likely to play, so Play does not depend on a live search from
Cloudflare's shared addresses. `novi_claim_due_link_requests` (migration
202612270001) picks the titles and the link finder (`LinkFinderWorkflow`,
`modules/acquisition/link-finder.ts`) searches for them.

- **Titles:** movies and shows on the Watchlist or own playlists of every
  account with access to this server. Starter and other people's public
  playlists are not included. The function reads personal lists with definer
  rights and returns only title identities.
- **Order:** titles a viewer could not play (below), then titles never tried
  (newest additions first), then rechecks.
- **Quality:** the streaming profile of the person who added the title last, or
  the default. A title keeps one saved link, so a working link saved for another
  preset counts as covered.
- **Movies:** one link. Unreleased movies are looked at again after 3 days.
- **Shows:** a pack for the season first, then single links for the next 3 aired
  episodes. They start where the person furthest behind left off. This is
  separate from `packs.catch-up`, which adds packs for seasons someone watched.
- **Links only:** a release must be cached in TorBox and pass the saved-link file
  check (1080p or better, sensible size). Nothing is added to TorBox.
- **Rechecks:** linked movies and ended shows after 60 days, airing shows and
  partly linked ones after 3, misses after 7, busy sources the next night. A show
  is also rechecked when its starting episode moves. A link TorBox no longer has
  cached is replaced. Manual versions are never touched.
- **Load:** searches start 45 seconds apart. A list search waits 5 and 15 minutes
  for busy sources, then leaves the title for the next night. A source that is
  always down does not count as busy unless at least half of them fail.
- **Failed plays:** when Watch Now finds only busy sources, it starts the same
  Workflow for that movie or episode. It retries for about eight hours, and this
  task tries again nightly for 14 days.
- Records idle for 180 days are forgotten. Skipped when TorBox is not configured.

### Check saved links (`saved-links.check`)

Every night, one show or up to four movies per batch. Keeps **Needs review** in
Saved versions current (`modules/acquisition/link-review.ts`, migration
202701020001).

- **Order:** titles never checked, then any checked more than 14 days ago.
  Opening a season or using **Check all links** checks a title sooner.
- **Checks:** still cached in TorBox, English, matches the title, size and
  resolution, and episodes missing from seasons that are mostly linked.
- **Reads only:** no link is changed and nothing is added to TorBox.
- A title that cannot be read is passed over until the next night.
- Skipped when TorBox is not configured.

### Clear old saved link history (`saved-links.prune-history`)

Every 7 days, at most 500 changes per batch. Removes undo history older than 30
days, and check results for titles that no longer have links. Saved links,
blocked copies and TorBox downloads are never touched.

### Remove unused TorBox downloads (`torbox.remove-unused`)

Every 7 days, at most 25 removals per batch (each is one TorBox request). The
TorBox torrent list is downloaded and parsed on cold acquisitions, and unused
torrents pushed it to 4.3 MB by 2026-11-25, enough to get hosted requests
stopped ([investigation](acquisition-subrequest-limit-2026-11-23.md)). Chosen by
the owner on 2026-11-25:

- **Only Novi's own adds:** Watch records each torrent it adds
  (`novi_torbox_added_torrents`, migration 202611250002), with the time and
  purpose (`playback` or `curated`). Only recorded torrents are considered.
  Torrents added in TorBox itself, through Novi's manual TorBox page, for saved
  versions or for audiobooks are never recorded and never removed. Torrents added
  before this change are not recorded either, so they are never removed
  automatically.
- **Proof of creation:** TorBox's own creation time must be no more than 10
  minutes before Novi's record. When Novi "adds" a torrent that was already in
  the account, TorBox returns the existing one; its earlier creation time shows
  it isn't Novi's. That record is dropped and the torrent is kept for good.
- **Removed:** a recorded torrent added at least 14 days ago that is finished and
  unused.
- **Superseded singles (2026-12-01):** first play adds a single episode for speed;
  background next-episode preparation then moves the season onto a verified
  season pack and marks the single-episode torrents Novi added for the covered
  episodes as superseded (`novi_mark_torbox_torrents_superseded`, migration
  202612010001). The next run removes those without the 14-day wait, and
  progress keeps them only if someone watched through them in the last day.
  Every other protection below still applies.
- **Kept:** AirLocked torrents, saved versions and default sources, torrents
  still downloading, anything any account is part-way through (any age) or
  finished watching in the last 30 days, and torrents without a TorBox creation
  time.
- **Rechecked each batch:** a fresh, complete TorBox listing (never acting on an
  empty one) and a fresh read of every protection
  (`novi_torbox_cleanup_plan`). Records for removed or vanished torrents are
  dropped (`novi_forget_torbox_added_torrents`), including when a later removal
  in the batch fails.
- **Per server:** records belong to the server that added the torrent. The
  preview never runs maintenance, so torrents the preview adds are not removed.

Backups no longer add torrents at all: Watch verifies up to three backup releases
from TorBox's cache, and a backup is added only when playback falls back to it.

### Expire old resume positions (`resume-positions.expire`)

Every night, one batch of at most 100 positions (issue #42). It clears Continue
Watching progress for titles nobody has watched within the period the account
chose under **Account › Keep resume positions**. It calls
`novi_expire_resume_positions` (migration 202610180025); the rules live there and
in [resume preferences and expiry](../personal-data/resume-expiry.md).

- **Opt-in per account:** "Never expire" is the default. Only accounts that
  picked a finite period themselves are affected. Accounts on Never, and
  accounts that never saved a choice, keep every position.
- **Kept:** viewing history, completion and watch time. Titles with recent
  playback or an active session, and titles without reliable viewing activity,
  are skipped.
- **Owner control:** `novi_resume_expiry_control.enabled` must be true;
  otherwise the run is skipped ("turned off in the database"). A run is also
  skipped when playback is saving progress at that moment.
- **Backlog:** a full batch of 100 records `backlog: true` and reports the
  `maintenance.resume_expiry_backlog` warning to Settings › Diagnostics. The task
  does not drain the rest; the next night continues.
- **Server-scoping exception:** resume positions belong to user accounts, so this
  RPC works across accounts and takes no server ID. That is safe because only the
  production Worker runs scheduled maintenance; the schedule state is still kept
  per server.
- Replaces the twice-daily local `activity.prune` call, archived with local mode.
  There is no `NOVI_RESUME_EXPIRY_ENABLED` variable any more.

## Before merging to production

Apply `supabase/migrations/202611170002_scheduled_maintenance.sql` manually
(after 202611140003, 202611150001 and 202611150002), then
`202611180001_retire_superseded_picks.sql` (after 202611070001 and 202611160002;
one additive function), then `202611180002_prune_orphaned_saved_sources.sql`
(after 202611160002 and 202611160003; one additive function). Until a task's
migration is applied, that task fails with a storage error in Settings and
retries; the other tasks are unaffected. It is additive: one table and
six functions; the existing cleanup function is unchanged. Without it,
production keeps the page-load cleanup, Settings shows the migration name, and
each window cron tick reports a storage error.

## Adding a task

1. Implement `MaintenanceTask` (`modules/maintenance/tasks.ts`): key, name,
   description, conditions, `intervalDays`, `batchLimit`, `leaseSeconds` and
   `run()`, which performs one bounded, idempotent batch and returns `done`,
   `more` (with a cursor) or `skipped` (with a reason). Throw on failure.
2. Add it to `MAINTENANCE_TASKS`. Supply `previousSuccess()` only when replacing
   an existing schedule.
3. Recheck eligibility inside each batch, scope every change to the server, and
   add any database function through a reviewed, additive migration (applied with
   `npm run db:migrate`). Pass the batch `signal` to every database call
   (`.abortSignal(signal)`).

Future candidates: duplicate magnet cleanup, pruning other built-up data, and
(on request) adopting torrents Novi added before 2026-11-25 into the TorBox cleanup.
