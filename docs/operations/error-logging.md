# Error logging

Novi records failures worth triaging later (issue #18) and shows them in
**Settings > Diagnostics > Errors**, grouped by type with a count per day.

## What gets recorded

Only failures that stop something the user asked for, or that point at a broken
setup or outside service. Normal outcomes are never recorded: cancelling, closing
the player, aborted requests, empty searches, or the first try of a retried step.

| Code | Severity | When |
|---|---|---|
| `torbox.auth_rejected` | error | TorBox rejected the API key |
| `torbox.rate_limited` | warning | TorBox answered 429 |
| `torbox.link_unavailable`, `torbox.request_failed`, `torbox.unreachable` | warning | TorBox outage or 5xx |
| `torbox.account_large` | warning | The TorBox torrent list is over 2 MB (at most hourly); see "Remove unused TorBox downloads" |
| `tvdb.auth_rejected` | error | TheTVDB rejected the credentials or token |
| `tvdb.rate_limited`, `tvdb.unavailable`, `tvdb.unreachable` | warning | TheTVDB outage, 5xx or 429 |
| `indexer.failing` | warning | One indexer failed 3 searches in a row |
| `subtitles.auth_rejected` | error | SubDL or OpenSubtitles rejected the key |
| `subtitles.quota`, `subtitles.provider_failed` | warning | Quota reached, or a provider failed |
| `subtitles.not_found` | warning | No English subtitle anywhere (some titles have none) |
| `database.migration_missing` | warning | A Supabase migration has not run yet |
| `progress.save_failed` | error | A watch-progress save failed in storage |
| `progress.rejected` | warning | A progress save was invalid |
| `playlist.save_failed` | error | Creating, renaming, deleting or changing a playlist failed |
| `section.load_failed`, `library.action_failed` | error | A TV page section, title details, related movies, or a watchlist/playlist/watched change failed on the server |
| `auth.unavailable` | warning | Supabase could not check a TV sign-in |
| `task.failed` | error | A background job failed its last attempt |
| `web.crash`, `web.page_crash`, `web.unhandled_rejection` | error | The website crashed or hit an unhandled error |
| `web.chunk_load_failed` | warning | Part of the page failed to load (often right after a deploy) |
| `web.playback_*` | error | The web player could not start or play a stream |
| `tv.crash`, `tv.unhandled_rejection` | error | The TV app crashed |
| `tv.section_failed`, `tv.title_failed`, `tv.related_failed`, `tv.search_failed`, `tv.playlist_failed`, `tv.my_content_failed`, `tv.library_action_failed` | error | A TV page or action failed |
| `tv.playback_start_failed`, `tv.playback_error`, `tv.playback_timeout`, `tv.resume_unreachable` | error | TV playback failed |
| `tv.converted_stream`, `tv.version_retries`, `tv.stream_renew_failed` | warning | Playback worked only after a fallback, or needed several new versions |
| `tv.keepalive_refused`, `tv.progress_rejected`, `tv.progress_stuck` | warning | Progress saves had to fall back, were refused, or waited over a day |
| `tv.signed_out`, `tv.update_check_failed` | warning | The TV lost its saved sign-in, or could not check for updates |

Web player sessions also keep their detailed playback diagnostics in the
activity log (Settings > Diagnostics > Logs), as before.

## Keeping noise down

- **Grouped:** one row per hour, code, item (subject), user and device, with an
  occurrence count. The panel totals rows per code and day.
- **Throttled:** a server isolate writes the same failure at most every 10 seconds.
- **Limited:** each web page load or TV launch sends at most 10 reports, one per
  code and item; the database keeps at most 50 app reports per device and 200
  per user per hour, so a client that changes its device ID gains nothing.
- **Small:** reports hold a code, a short message, the item and small details.
  Keys that look like paths, URLs, tokens or passwords are redacted, and server
  reports keep an error's type and code, not its message. Links in a message or
  subject lose their query string and fragment, which can carry signatures or tickets.

## Where it is stored

- **Hosted:** Supabase table `novi_error_reports` (migrations
  `202611160001_error_reports.sql` and `202611230001_error_report_user_limit.sql`). Rows are per server, so
  preview and production keep separate reports in the shared database.
  Production deletes reports older than 90 days, at most daily; preview never
  prunes.
- **Local server:** the activity log, as error and warning records.

Web and TV apps send reports to `POST /api/v1/diagnostics/errors` (signed in).
Each keeps a small outbox (`novi.error-outbox.v1`, `novi.tv.error-outbox.v1`), so
a crash or sign-out does not lose them; they are sent on the next visit. The web
outbox sends up to two batches of 10 per visit and removes only the reports it
sent, so two open tabs never drop each other's reports.
Administrators read them from `GET /api/v1/admin/errors`.

## Adding a report

Server code calls `reportFailure` from `modules/observability/report-failure.ts`
on a failure path. It never throws. In a hosted Worker request it writes the report
in the background (`ctx.waitUntil`), so the failing request is not slowed; local
servers wait at most 1.5 seconds. Pick a stable
`area.what_happened` code, `error` when the user's action failed and `warning`
when it worked after a fallback or the setup needs attention.
