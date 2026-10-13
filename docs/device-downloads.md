# Downloading videos to Files

Updated 2026-10-12 after physical-iPhone testing.

## Use

1. Choose Download to Files on a movie or Download episode on an episode.
2. Downloads tracks server preparation. Its saved **Prefer device-compatible
   sources** setting favors H.264/SDR release hints for new acquisitions; matching
   and cache priority remain. FFprobe validates actual codecs.
3. Tap **Download MP4** directly beside a ready file. On HTTPS iPhone/iPad this uses
   the tested Safari-specific handoff. If the Home Screen app does
   not show a prompt, use **Copy link for Safari** and paste into Safari; the link
   downloads the file directly without an intermediate page.
4. Ensure the file is local under On My iPhone, or fully downloaded from iCloud.

Safari owns transfer progress. Novi cannot report native byte progress or confirm
that a file was saved. It reports preparation and that a download was requested.

## Why the save path changed

A physical iPhone test produced a 1.08 GB file and crashed during the file-share
handoff. Large-file memory pressure is a likely cause, not a confirmed diagnosis.
Novi no longer fetches/wraps entire movies as File objects, preloads staged files,
or invokes navigator.share with video data. Existing exports can use the new link
without re-conversion. Remove prepared copy also removes legacy OPFS staging; it
never deletes files already saved to Files. Download history is device/origin scoped.

## Handoff security

### iPhone launch experiments

Each prepared row includes Download MP4, Download in VLC, Play in VLC,
and Copy download link. VLC links use its `vlc-x-callback` download/stream actions;
the entire signed HTTPS URL and download filename are encoded as parameters.
The primary download action uses `x-safari-https` on HTTPS iPhone/iPad, which the owner
confirmed works. Desktop and HTTP origins retain direct native-browser downloads.
These options require physical-iPhone testing; iOS may prompt, reject the scheme or
stay in the app. Novi cannot detect VLC installation or confirm app launch and does
not automatically redirect after a timeout. Copy download link remains a fallback.

Owner testing confirmed VLC playback, VLC downloading and the Safari handoff work.
VLC downloads may appear after the app opens at its previous screen. Download copy
in VLC fetches its own copy of the prepared server file; it cannot reuse a Safari
or browser-staged file. It does not require server conversion again. To avoid
another network transfer for an already saved file, use Files → Share → VLC; iOS
may still import/copy it into VLC's storage. Native request diagnostics record
method/status/client without the signed URL for future download troubleshooting.

References: [VideoLAN download scheme](https://mailman.videolan.org/pipermail/vlc-devel/2014-October/100020.html),
[Safari scheme report](https://bugs.webkit.org/show_bug.cgi?id=240025).

The authenticated endpoint checks ownership/readiness before issuing an HMAC-signed
link valid for one hour, bound to one export and owner. Only exact GET/HEAD save/file
routes bypass cookie login with a ticket; they verify signature, binding, expiry and
worker ownership again. These links grant no login session or other file/settings
access. Do not share them. Responses use private/no-store and no-referrer headers.
Signing needs at least 32 characters in NOVI_CONFIG_ENCRYPTION_KEY or the Supabase
secret/service-role key. Secrets/provider URLs stay server-side. Deleting an export
invalidates access to that file.

## Conversion and recovery

H.264/AAC stereo packages without re-encoding. H.264 with other audio copies video
and converts audio; other SDR video converts to H.264 up to 1080p without upscaling.
Packaging still transfers source bytes to the server. Release names are hints,
not codec guarantees; disable the preference to use normal acquisition selection.
Subtitles and HDR tone mapping remain unsupported. Viewing through Safari, Files or
VLC does not sync progress back. Use the [Novi offline player](offline-player.md) to
open the saved file and sync its confirmed title/episode progress. One conversion runs at a time; retention limits are three prepared/active
exports per user and ten server-wide, expiring after 24 hours. Use Start again for
expired copies. Server preparation can continue while the page is closed; Retry
checks its export. Cancel removes the export, not the cached TorBox source.

## Validation

Real MP4/codec/range/ownership/cancellation checks and ticket tampering/wrong-file/
expiry tests are automated. Physical iPhone Safari downloading needs retesting.
The original tiny-file browser fixture did not expose the gigabyte-sized share crash.

Sources: [WebKit installed-web-app download report](https://bugs.webkit.org/show_bug.cgi?id=275288),
[Apple Files download guidance](https://support.apple.com/en-au/102440).
