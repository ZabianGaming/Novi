# Offline Files player

## On iPhone

1. While online and signed in, open Downloads and download the MP4 through Safari.
   Ensure the file is actually downloaded in **On My iPhone**; an iCloud placeholder
   needs a connection before it can be opened.
2. Open **Offline Player** from Downloads, My Profile, or More. Wait for
   “Offline player is ready on this device.” Use the same Novi URL and Home Screen
   app/browser that you will use offline; browser storage is origin scoped.
3. Choose **Open video from Files**, select the MP4, and confirm the suggested
   movie/episode. The match comes from your download records or saved watch history.
   Ambiguous names require choosing the correct title. Unmatched files still play
   and resume locally, but do not sync to an account.
4. Watch normally. Resume positions save every five seconds and on pause, seek,
   completion, close and page backgrounding. Reopen the file after relaunching;
   web apps cannot silently reopen an earlier Files selection.
5. Reconnect and open Novi to sync automatically, or press **Sync progress** in
   the offline player. An expired session needs online sign-in again. Pending
   progress stays with the original account when another account signs in.

## Implementation and limits

- The static `/offline.html` player is cached by `/offline-sw.js`. Only its HTML,
  CSS and JavaScript are cached. Offline navigation falls back to this player;
  the entire catalog, authenticated pages, APIs, streams and signed links are not cached.
- Mobile startup gives navigation up to eight seconds per attempt and retries
  once after a network failure or temporary gateway error before falling back.
  If the offline player appears in place of an ordinary Novi page, it performs
  three bounded, uncached connection checks and returns to the original page
  when Novi responds. A Retry Novi link remains available, and an online event
  or restoring the page from browser history can restart the checks. A one-minute
  cooldown prevents automatic reload loops.
  Opening `/offline.html` deliberately never redirects; opening the file picker cancels
  recovery so downloaded playback is not interrupted. The recovery probe uses
  the public configuration endpoint rather than fetching authenticated pages or
  consuming an authentication callback. It caches no account data.
- Video uses a file picker and `URL.createObjectURL`, so no additional download,
  whole-file memory copy or upload is required. Novi's MP4 exports use H.264/AAC;
  other selected formats depend on the browser's codec support. No subtitles yet.
- Matching uses confirmed TVDB movie/series identifiers and season/episode numbers.
  Filenames are suggestions, not account or content identity. Saved file associations
  use name, size and modification time; renamed files can be matched again.
- Local progress/outbox is scoped to the last authenticated account. Offline use
  does not authenticate against the server or grant server access. Anyone with
  access to this browser/device can see its cached title metadata.
- The outbox stores immutable entries, compacting older positions for the same title.
  Sync removes only entries in its original snapshot, retaining concurrent new writes.
  Reads and writes verify the expected authenticated owner. Original watch timestamps
  are preserved; newer server progress wins. Start over is an intentional new update.
- Browser storage can be cleared/evicted. Files copies remain separate, but cached
  player assets and unsynced progress can be lost. Device clock errors can affect
  timestamp conflict resolution. This is not a guarantee of permanent offline storage.
- After an app update, reopen online to refresh its service worker. Server transfers,
  Safari/VLC progress and playback in those external apps do not report viewing
  progress to Novi; syncing requires watching through Novi's offline player.

## Validation

Automated checks cover filename/episode matching, ambiguous titles, the server
progress contract, account isolation, failed sync retries, concurrent saves and
cache scope. Browser fixture verification covers selecting a local MP4, resume,
seek/pause, reopening with the server stopped, and reconnection sync. Physical
iPhone Files selection, Home Screen relaunch and airplane-mode playback still need
owner acceptance testing.
