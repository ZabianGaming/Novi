# Player controls and playlists

## Viewing progress

Movie and episode progress starts at a playback position of 60 seconds. Shorter
previews do not create viewing history or Continue Watching entries, and do not
overwrite a previous resume point. Legacy incomplete records under this threshold
are excluded when reading history; no database migration is needed.

Novi marks a video watched at 90% of its full duration, matching Plex's default
[Video played threshold](https://support.plex.tv/articles/200289526-library/).
Actually finishing a video also counts, including short videos. Manual Mark watched
continues to work even when runtime is unknown. The earlier two-minutes-remaining
shortcut is removed. Progress is based on playback position, including seeking.

The player uses a probed source runtime for transcoded sessions when available.
When only a growing HLS playlist duration is known, percentage-based completion
stays disabled to avoid premature completion. Online saves, API acceptance, offline
outbox syncing and title-page resume selection all use the one-minute start rule.
Audiobook chapter/listening tracking is separate.

## Player

- The timeline prefers the server-probed full runtime, so native HLS reporting
  an unknown or growing duration cannot collapse the scrubber to zero. Duration
  changes refresh the controls; a half-second sample keeps the clock current when
  native time-update events are delayed. Scrubbing, skips, resume and Media Session
  seeks share the same runtime bounds and display the actual media position.
- Seek requests and browser-rejected seeks appear in bounded playback diagnostics.
  Copied-video HLS retains its actual variable segment timing; it must not be
  replaced with the fixed-segment manifest used for video transcoding. Seeking to
  a portion still being prepared can require buffering. No media worker restart
  or database migration is needed for this client timeline fix.
- Desktop double-clicking the video surface toggles fullscreen. A short delay
  distinguishes a desktop single surface click from a double-click. Both Play
  buttons and keyboard activation respond immediately; touch surface taps only
  show or hide controls.
- Rewind and forward buttons seek 15 seconds and clamp to media boundaries.
  They appear around Play in both the center and bottom controls.
- A stronger bottom gradient appears with the controls. SVG close icons avoid
  the baseline offset of the previous text glyph.

## Playlists

`/playlists` lists the signed-in user's saved movie and series collections.
Users can create, rename, delete collections, and remove saved title references.
Title details include Add to playlist beside Add to watchlist. Its dialog shows
membership checkboxes and always offers New playlist; creating there immediately
adds the current title.

Playlists do not expire or clear when a title is watched. They save metadata and
title links rather than owning a download or changing disk-retention settings.
They are account-scoped. Without configured authentication Novi uses one local
Owner account, so separate people require separate signed-in accounts.

The API derives user identity from the session and constrains ownership within
every database read and write. `20261006_user_playlists` creates the parent and
item tables automatically. Backups include both tables; earlier backup manifests
remain supported.

## Validation — 2026-10-06

Working: production build and TypeScript checks; 517 regression tests; browser
creation and rename, saved title navigation, Escape dismissal, fullscreen
entry/exit without changing paused state, exact 15-second seeks, and desktop/
390-pixel player layouts. The UI fixture uses generated media and its own
temporary database. Local regression output: `.novi/ui-test-run.log`.

Reload Novi and start a fresh player to use the updated client controls. These
changes do not require restarting the media worker.

## Mobile title flow — 2026-10-11

Watch/Resume prepares media on the existing title page, with a short Preparing
button label and detailed status directly below the title actions. Cancel stops
preparation. The player overlay opens only after acquisition confirms a ready
file and the server resolves playback props. The original
button tap primes the same video element before acquisition and session setup,
so Safari can retain its playback permission when the stream arrives. Closing
returns to the unchanged title page, and browser Back returns to the page that
opened that title. Pending preparation is ignored after closing. A direct watch
link still attempts autoplay and offers Play if the browser blocks it.

Verified the delayed-open flow at 390 × 844: the title remained scrollable with
no open playback dialog during acquisition, ready media opened and started
automatically, and Cancel restored the Resume button without opening playback.

Title overviews collapse after two lines on mobile (three on desktop), with a
faded final line and “See more” for the full description. Short overviews remain
fully visible. “See less” restores the compact view without changing title actions.

Native iPhone autoplay still needs device verification; browser permission and
device power settings can require a manual Play tap even with this flow.

## Playback verification — 2026-10-12

Working: 34 focused regression checks, two real FFmpeg integration tests,
TypeScript and scoped lint. Desktop TorBox playback started from the title's
button without a second Play tap, and both The Pitt S1 E1 and the affected
Fellowship of the Ring file played continuously for more than a minute.
Close followed by Back returned to Home. Moana's description expands/collapses,
and its Play, Watchlist and Playlist controls fit above mobile navigation at
390 × 844. Native iPhone autoplay remains a device retest.

Desktop reconnect causes addressed: stale completed jobs with evicted output,
and automatic PGS picture-subtitle selection requesting unsupported burn-in.
The web player retains its external English WebVTT caption path; embedded
picture-subtitle burn-in is still unsupported and now returns a clear error.

## Playback-first title layout — 2026-10-12

Title pages use artwork behind a compact mobile overview and a full-width
Watch/Resume action. Watchlist and Playlist sit together below it. Preparation
status and Cancel remain on the title page. Retention and watched-state controls
remain available under Title options; desktop retains the poster alongside the
title content.

Series show one season at a time with a labeled picker and thumbnail episode
cards. Direct continuation URLs select the requested season/episode; otherwise
the latest resumable season opens, or Season 1 for a new viewer. Manual season
selection is preserved while progress updates arrive. Season options retain
bulk watched-state and storage controls.

Verified phone and desktop layouts, long movie descriptions, season switching,
direct episode anchors, Playlist access, and Title options. Eleven focused
navigation/season/playback-launch tests and TypeScript pass; lint has no errors
(the existing plain image approach retains its optimization advisory).
