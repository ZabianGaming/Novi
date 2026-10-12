# Downloading videos to Files

Implemented on `codex/local-backend`, 2026-10-12.

## Using it

1. Open a movie and choose **Download to Files**, or choose **Download episode**
   for a TV episode. The series overview downloads the episode currently selected
   by its Watch/Resume action, not an entire season.
2. Novi opens **Downloads**, also available in desktop navigation, mobile More,
   and My Profile. Keep this page and the app open through preparation and transfer.
3. Novi follows the existing local/ready/TorBox cache-first acquisition flow, then
   creates a complete MP4. Preparation and device-transfer progress are separate.
4. When the row says Ready, tap **Save to Files**. On iPhone, choose Save to Files
   from the share sheet and a location under **On My iPhone** for offline access.
5. Check the saved file before removing Novi's temporary copy. Removing that copy
   does not delete a file already saved to Files.

The web app cannot choose a Files folder silently or verify the user completed a
save there. It therefore reports a device handoff rather than claiming a confirmed
save. On browsers without file sharing, the action hands the staged file to the
browser's download manager. **Download in browser** is also available for a prepared
server file; its transfer progress is handled by the browser, not Novi.

## Progress, interruption and storage

- The Downloads list and temporary files belong to this authenticated user on
  this device/browser origin. It is not a cross-device download history.
- Device transfers run one at a time and write chunks to origin-private filesystem
  storage rather than holding the whole video as a JavaScript byte array.
- Newer Safari uses writable streams; older Safari uses a dedicated worker with
  synchronous OPFS access. If storage APIs/quota fail, use the browser download link.
- Closing, reloading or leaving this page interrupts an active device transfer.
  **Retry** can reuse a prepared export; the transfer restarts from byte zero.
  **Start again** obtains a new source/export. Already completed temporary files can
  be recovered after a reload while browser storage remains available.
- Free space is needed for both the temporary copy and the final Files copy.
  Browser storage can be removed by browser/OS cleanup. It is staging storage,
  not a permanent offline library. Remove temporary copies when no longer needed.
- Cancelling stops device transfer and requests server export cancellation; it
  does not delete the matched TorBox download or interrupt a playback session.

## Export implementation and limits

- Server exports use a separate worker `DownloadManager`, stored under
  `<NOVI_LIBRARY_ROOT>/.novi-downloads`. Completed files and source-free job metadata
  survive a restart; unfinished conversions are marked failed and must be retried.
- Authenticated web endpoints bind every worker request to the current server user.
  Jobs/files/cancellation are owner checked; signed provider links stay server-side.
  Files are streamed with attachment headers and byte-range support. Connection
  setup has a timeout; a large response body is not limited to fifteen seconds.
- Output is MP4, H.264 video, AAC stereo audio, with MP4 fast-start metadata. Compatible
  1080p-or-smaller H.264 is copied; other SDR video is converted up to 1080p.
  Prefer an English audio track, then default/first audio.
- HDR sources are rejected until a validated tone-map path is implemented. Do not
  silently turn HDR into washed-out SDR. Subtitles are not included in this first
  version; offline viewing progress is not synchronized back to Novi.
- One export conversion runs at a time; admission also checks existing playback
  transcode load. Export processing still consumes server resources. At most three
  prepared/active exports per user and ten server-wide are retained. Remove old
  exports to make room. Available server disk space is checked before conversion.
- Server exports expire after 24 hours; automatic cleanup runs once per minute.
  The client can still save a fully staged device file after its server export expires.

## Validation

- Real two-second FFmpeg fixture: complete MP4, H.264/AAC probe, content length,
  byte ranges, worker-token authentication, cross-user rejection and cancellation.
- Cancellation during probing prevents conversion; persisted metadata excludes
  source URLs. Existing build/regression suite passes.
- Isolated browser fixture: acquisition/preparation states, streamed OPFS transfer,
  ready-to-save state and recovery after reload, with phone-sized layout checks.
- Physical Safari/Home Screen Save to Files and large-file storage/share behavior
  remain device acceptance checks. This does not add offline playback inside Novi.

## References

- [WebKit OPFS support](https://webkit.org/blog/12257/the-file-system-access-api-with-origin-private-file-system/)
- [Web Share file handoff and user gesture](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/share)
- [Apple Files download guidance](https://support.apple.com/en-au/102440)
