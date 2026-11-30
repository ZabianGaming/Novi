# Playback debugging

TV Watch Now starts with exact-episode discovery. If that yields no usable cached
source, it can check season and series text queries. Broader results need a
TorBox file list that contains a playable match for the exact episode. Hosted
fallback caps each text round to two indexers to stay within the request budget.
During exact discovery, the first eligible results can start one short TorBox
file-metadata request for up to three hashes. The final ranking reuses that
metadata and considers the complete search result.

When a web or TV playback session starts, Novi validates the immediate successor
against TVDB. An unknown or future air date stops preparation. It checks the
current pack and other account copies before adding one release to TorBox.
Cached packs need a verified file. An eligible exact-episode release can start
downloading in the background when no verified cached pick is available.
Activity traces identify this work with the `next-episode` mode. Hosted starts
deduplicate per server and TorBox account for ten minutes.
These traces include the initiating session, `fromItemId`, and a bounded
`reason` for skipped or failed preparation. If the next episode was never
resolved, the trace uses the current episode as its item.

Replays verify an existing file before discovering releases. Speculative backup
preparation also stops when the saved reference or an account copy is playable.
In `playback-acquisition` activity, `retryReason` distinguishes acquisition
retries from first selections. `previousJobId` links a retry to the prior TorBox
job when the client has its ID. Neither field contains provider messages or URLs.

## Local diagnostics

- The web terminal contains Vite, request, and build errors. Terminal output is
  not automatically persisted by the development commands.
- The media worker captures bounded FFmpeg diagnostics in memory. Task
  reconciliation copies observed transcode diagnostics into the database.
- Settings exposes playback sessions, transcodes, activity, tasks, and health.
  The corresponding admin endpoints include `/api/v1/admin/playback/sessions`,
  `/api/v1/admin/playback/transcodes`, and `/api/v1/admin/activity`.
- Development database state lives under `.wrangler/state/v3/d1`. Production
  Node startup defaults to `.novi/novi.sqlite3`. Inspect only the required tables
  when debugging; server settings contain encrypted credentials.
- The local worker restarted during this investigation writes stdout and stderr
  under `.novi/logs/media-worker-*.log`. Its process ID is recorded in
  `.novi/logs/media-worker.pid`. These files are ignored by Git. Starting the
  worker with the usual `npm run dev:media` returns to terminal-only output.

## Pause and quality fixes — 2026-10-06

The session-based worker previously served an unfinished FFmpeg EVENT playlist
directly to browsers. The moving live timeline could advance native HLS playback
after a pause. Known-duration video conversions now expose a complete VOD
timeline while the encoder continues writing segments. Forced keyframes keep
the advertised segment boundaries aligned, and pending segment requests wait
for the encoder. Remux/audio conversions retain their actual encoder manifests
because copied video has source-dependent keyframe spacing.

TorBox Auto previously selected 720p unconditionally and used the compressed
source bitrate as the H264 output budget. Recent playback records showed a
1080p output limited to 897,783 bits/second with the ultrafast preset. Auto now
uses source/device resolution limits, H264 has a resolution-based budget capped
by policy, and software conversion uses veryfast with CRF 21 and a bitrate cap.
Explicit lower quality choices trigger resizing. Output rendition dimensions
and bitrate budgets participate in the shared job signature.

Validation: production build, TypeScript, 510 regression tests, a real FFmpeg
1080p conversion with aligned segments, and generated-media pause/resume checks
through both hls.js and native HLS. Both browser checks measured zero change in
the paused position on resumption. Full test output is locally available at
`.novi/playback-test-run.log`. No TorBox download was added for validation.

For changes to `services/*.mjs`, restart the media worker. The web development
server reloads application modules; reload the player and start a new playback
session to apply a changed plan.
# Client and delivery diagnostics (2026-10-12)

Fresh playback sessions send bounded browser events to the server activity log.
Categories: `playback-client`, `playback-delivery`, and `playback-server`.
Inspect them through `/api/v1/admin/activity?category=playback-client&limit=100`
(administrator access), or the existing activity viewer.

Client events include metadata/data readiness, waiting/stalled/seeking, autoplay
outcomes, media error codes, hls.js errors, and ten-second no-progress samples.
Snapshots contain position, ready/network state, buffered ranges, video dimensions
and decoded frame count when the browser exposes it. Events are batched; no
timeupdate stream, signed source URLs, tokens, or raw browser error messages are
uploaded. The endpoint verifies session ownership, limits payload/event sizes and
uses an allowlist for stored details. Late events can arrive after closing.

Delivery diagnostics record initial manifest/init/first-segment response status,
latency and declared byte count, plus slow (five seconds or more) or failed
artifact responses. These record server response preparation, not proof that
the phone received every byte. Native Safari does not expose all HLS requests to
JavaScript; pair delivery records with the client's buffer and error snapshots.
Session startup failures record the worker error code and status separately.

The browser episode player reports `playback.client.intro-button` in the same
activity log, once per status per session. `introStatus: shown` means Novi
displayed Skip Intro. `no-marker` means the delivery supplied no intro marker,
and `provider-conversion` identifies TorBox's alternate delivery path without a
reviewed marker for its timeline. A received
marker can also report `duration-mismatch`, `timeline-unavailable`, or why the
button was suppressed at the current playhead. `after-intro` includes the final
two-second lead-in, when a skip would seek backward. `hasIntroMarker` records
whether the client received a marker. Use a fresh playback attempt on preview
to capture these events.

`playback.client.intro-provider` reports the optional IntroDB.app lookup
outcome. `matched` is a candidate accepted for manual Skip Intro. `no-data`,
`version-mismatch`, `ambiguous`, and `unavailable` explain why no community
marker was applied. Use `intro-button` to see whether it actually appeared.
The server's `introdb.lookup_unavailable` report records the provider, HTTP
status, transport failures and invalid responses. A separate
`introdb.session_lookup_failed` report identifies session-path failures.
The web and TV players look up a community marker as soon as the playback
timeline is available and check again if its reported runtime changes.
Reviewed markers get priority when their runtime matches. The provider lookup
honors provider rate limits.
Playback checks saved markers first and retains successful community lookups
for the selected file. A later play can reuse a validated marker during a
provider cooldown.

### Measuring next-episode intro preparation on preview

The `playback-acquisition` activity entry with mode `next-episode` joins the
episode being watched (`fromItemId`, `sessionId`) to its successor (`itemId`).
`sourceReadyMs` measures time from prep start to selection of a playable file.
`introPreparation` records its own wall time, outcome, provider status, cache
or cooldown, and actual fetch attempts for marker reads, TorBox runtime,
provider, marker write and retry scheduling. These counts exclude the rest of
acquisition, retry claims and diagnostic writes. A saved prepared or
audio-matched marker for the source short-circuits the outbound provider call.

In Cloudflare preview Workers Logs, find `playback.next_episode_intro` and open
its associated invocation to read CPU and wall time. Use an isolated watch
window to count incoming requests in invocation logs. Keep browser platform
and delivery method consistent and note the watch duration. Compare a saved
marker, a fresh lookup, and provider errors separately. Browser
`playback.client.first-frame` measures from diagnostic attachment to the
first presented frame, with `loadeddata` available as a startup proxy on older
browsers. Compare the next episode's `intro-button` outcome to the previous
episode's prep trace to see whether prep completed in time.

On a transient provider failure, next-episode intro prep schedules one retry
on the current playback session. The retry waits at least one minute for a
fresh failure, honors a longer provider cooldown, and is claimed by an
existing unpaused heartbeat. It checks the saved markers again and reuses
the source and runtime from the first attempt. Preview logs the outcome as
`playback.next_episode_intro_retry`. The original episode continues playing
while the retry runs in the background.

IntroDB.app receives a server-resolved series IMDb ID and episode numbers.
The provider supplies timestamps per episode. Novi checks the returned episode
and range before saving it for a selected file with its observed runtime.
Supabase labels new community markers `introdb-app` and older markers
`theintrodb`. Reviewed and audio-verified file markers take priority.

For a manually checked recurring opening, a service-role entry in
`novi_series_intro_defaults` applies by TVDB series ID to existing and future
episodes in the project. File-verified ranges take priority. Playback checks
the default against the measured runtime and uses it ahead of community
markers. Next-episode prep can reuse the default without a provider lookup.

For historical TheIntroDB reports, `introdb.rate_limited` is reserved for HTTP 429 and records available
quota and reset headers, the response format, and a recognized provider error
code. The `introdb.lookup_unavailable` report also records these details for
provider server errors. A challenge flag identifies explicit Cloudflare challenges. Cached
failures and cooldown skips leave the fresh response report intact. Check the
remaining counters to distinguish short bursts, daily usage, and per-episode
limits. A quota-check HTTP 500 can also occur with burst capacity remaining,
including on the provider's own sample request outside of Novi.
Set `NOVI_THEINTRODB_API_KEY` as a Worker secret or local server environment
variable to use a dedicated account. The `authenticated` field identifies
which mode sent a failed request. Caching and provider cooldowns apply in
either mode. The published v4
`/media` budgets are 5,000 anonymous requests per IP per day and 100,000
authenticated requests per day.
[TheIntroDB v4 limits](https://mailing.theintrodb.org/archive/v4-announcement)

Logs apply to new attempts after refreshing Novi; past Safari events cannot be
reconstructed. Diagnostic failure does not interrupt video playback.

