# Downloading videos to Files

Direct-source selection now uses conservative format hints and device playback
validation instead of mandatory FFprobe checks. See the
[format preference and direct-playback update](conservative-direct-playback.md).
Original-file compatibility is not guaranteed before saving; server conversion
and legacy prepared exports remain separate features.

## Direct TorBox downloads — 2026-10-19

New Downloads entries select a device-compatible TorBox source and offer
**Download original**. Media transfers from TorBox directly to the device:
Novi requests the link but does not fetch, stage, remux or convert the file.
Original filenames/formats are retained. Browser capability registration,
H.264/SDR preference and existing brief source compatibility probes remain;
this change does not remove FFprobe or change streaming delivery settings.

The download selection explicitly skips local-library sources, independently
of the server's direct-streaming toggle. Polling remains page-driven. Closing
the page interrupts Novi's checks, while TorBox continues its own acquisition;
Retry checks the existing selection/acquisition flow on return.

Only the Novi source reference and display metadata are saved in device download
history. Temporary CDN URLs are held in memory, refreshed while open and can be
renewed with **Refresh download link**. Authenticated link issuance checks the
configured TorBox account's file/readiness and preserves the existing explicit
account-key-exposure policy. It never accepts an arbitrary source URL.

The browser owns transfer progress; Novi records a request, not confirmed file
completion. Safari may open media rather than save it depending on CDN headers.
Save from the browser, copy the temporary link, or use **Download in VLC**.
Original codecs must be supported by the selected player. External subtitle
files are not bundled. Opening the saved file in Novi's offline player retains
the existing matched-title progress/history/watch-time synchronization.

Existing ready server-prepared MP4s remain accessible through the legacy signed
handoff. Removing a direct entry only removes its list record, never the TorBox
file or a copy already saved on the device. New entries create no prepared copy.
Legacy conversion/export endpoints remain for compatibility; they are not used
by the new Downloads flow.

Automated provider/route/acquisition checks cover safe issuance, original file
metadata, credential blocking, missing/not-ready files and direct selection.
Physical iPhone/iPad save-to-Files and VLC handoffs still require device testing.
Validation: 971 full-suite tests passed, followed by 18 final focused API/UI/
acquisition checks, TypeScript and scoped ESLint. Production builds pass with
the existing chunk-size and duplicate CSS-emission warnings.

## Historical prepared-MP4 implementation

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
