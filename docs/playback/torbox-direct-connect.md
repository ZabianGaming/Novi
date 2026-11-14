# Direct TorBox playback

The [conservative direct-playback update](conservative-direct-playback.md) removes
mandatory worker probes from direct acquisition and resume. The device now tests
actual playback, with bounded replacement for reported format/decode failures.
The default-on system preference favors conservative format hints. Probe-related
descriptions below record the earlier implementation; explicit Novi routing still
uses real media inspection for conversion planning.

TorBox video sessions default to browser-to-CDN media delivery when direct
streaming is enabled in System Settings → TorBox. Novi authenticates
the viewer, selects the registered source and creates a tracking session, but does
not relay or convert the video during direct session creation. Resume and
acquisition compatibility checks can briefly probe metadata. The session JSON
contains `delivery: "torbox-direct"`, an HTTPS `streamUrl` and a conservative
`refreshAfterSeconds`. Generated URLs are visible to the viewer and can be copied.
Live verification found that current TorBox CDN links can contain the full account
API key, rather than an independent scoped token. Browser issuance rejects these
by default and offers Novi routing. This installation's owner explicitly approved
`NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE=true` for trusted family viewers. With that
opt-in, key-bearing URLs are permitted only on recognized TorBox CDN domains;
the CDN link's expiry does not make the embedded account key temporary. Server
proxy/probe/subtitle paths accept provider URLs without exposing them to clients.

The player retains stable Novi watch links in history, never provider URLs. Existing
account-scoped history/outbox updates run approximately every ten seconds while
playing, plus pause, seek completion, ending and page lifecycle saves. Session
heartbeats also run every ten seconds and report play/pause/seek events. The existing
one-minute viewing threshold and 90-percent completion policy are unchanged. Final
page-exit delivery is best effort; failed history writes remain queued locally.

`POST /api/v1/playback/sessions/{id}/direct-url` refreshes a URL for its authenticated
owner while the session/source remain active. Refreshes are coalesced by source
and rate limited per session in the server instance. Initial refresh timing uses
the remaining guarded cache lifetime; subsequent URLs refresh after two hours.
Provider expiry remains authoritative. Renewal reloads the same video element and
restores position and paused state. It never rewrites TorBox signatures with Novi
playback tokens. A failed direct connection receives one fresh URL attempt, then
automatically searches for a compatible copy to continue directly from TorBox at
the saved position. One automatic search cycle uses the existing bounded candidate
retries; a failed replacement does not start another cycle. **Try streaming through
Novi** remains an explicit secondary choice;
the Info panel also offers this action.

Novi routing is an explicit choice retained for that player session, including
quality and audio changes. It creates a replacement tracking session at the same
position and releases the old session. Compatible files use the existing guarded
range proxy; incompatible files use existing remux/audio/video HLS processing.
Provider outages may affect both routes. Direct delivery exposes only original
quality choices and does not promise selectable embedded audio tracks.

Direct subtitle discovery skips remote video probing/extraction and instead uses
cached tracks, TorBox subtitle sidecars or external providers. After selecting Novi
routing, embedded extraction remains available. Existing acquisition-time HDR
verification may still perform brief remote probes before playback; direct
delivery removes ongoing video relay, not every possible provider byte read.
Local-library playback, downloads and background imports retain their pipelines.
Legacy watch links without a registered canonical item offer explicit Novi routing
instead of silently starting the proxy.

Validation uses generated media and mocked provider responses: direct source
delivery, seeking, one refresh, manual fallback with position continuity, session
ownership, terminal sessions, missing sources, URL credential rejection and existing
playback regressions. Actual TorBox CDN expiry and physical iPhone/Safari behavior
require a live device check; the fixture cannot prove those properties. Follow-up
live checks of two files on `*.snam.tb-cdn.io` confirmed account-key-bearing URLs
and HTTP 206 byte ranges. The owner approved local client-key exposure after that
finding.

When TorBox reports a temporary link-generation failure (HTTP 5xx, rate limiting
or `DATABASE_ERROR`), Novi returns a fixed safe message with HTTP 503 and carries
`Retry-After` through the acquisition/session/renewal APIs. Watch startup and
session creation make at most two client retries, show the wait, honor provider
delays up to two minutes and support cancellation. Longer delays return the error
without retrying early. Other errors are not retried. A persistent TorBox database
error still prevents playback, including server routing, because both need TorBox
to issue a working source URL.

## Resume on another device

Resume first checks the authenticated account's saved movie/episode and exact
registered source through `POST /api/v1/playback/resume`. The server verifies the
device, title/episode association and actual TorBox/local-file availability. It
rebuilds a stable Novi watch URL and includes the saved position, so a phone does
not need to finish populating its browser history before resuming correctly.
An unfinished source remains pinned while preparing. Only confirmed missing or
unusable sources fall through to the normal library/TorBox/indexer search;
provider/history/worker outages do not trigger a new release search.

For a saved TorBox source, session creation briefly probes the original file and
checks codecs, audio, resolution, bitrate and HDR against the new device. This is
a metadata read, not a full-file import or ongoing video relay. Compatible media
receives direct delivery. Incompatible files return `direct_source_incompatible`
and automatically search for a compatible copy, carrying the saved timestamp to
a different TorBox file. Authentication, ownership, credential policy and temporary
provider errors do not trigger this search. Different editions may require a manual seek adjustment. The optional
**Try streaming through Novi** action retains the same file and position.
Apple HEVC with an explicit non-`hvc1` sample entry fails the direct check; an
unknown tag permits a direct attempt. Selecting Novi uses remux/audio/video
processing as appropriate.
If the original HDR copy cannot be converted, existing bounded SDR replacement
recovery is available after the viewer selects Novi routing.

Start over, offline-download preparation and explicit failed-source replacement
skip the saved-source preference. Physical iPhone playback still requires a device
retest; automated tests cover cross-device position, source ownership, compatibility
rejection and same-file conversion without starting a conversion before consent.

With direct streaming enabled, title/episode Watch and Start over use `directOnly` acquisition. New selection
skips local assets, prefers broadly compatible H.264/AAC/MP4 releases and verifies
actual container, audio/video codecs, device limits and HDR using a brief probe.
Polling retains the same policy. Failed copies are excluded with bounded retries;
provider outages remain errors rather than silently choosing server delivery.
Resume still checks the saved source first. Downloads and explicit local-library
playback retain their existing paths. This removes ongoing media relay; metadata
probes can still read small portions of the file through the media worker.

Movie recovery matches the individual file title and year inside collections before
ranking or applying exclusions. A failed movie cannot turn into another film from
the same pack. Explicitly unsupported file containers are skipped before probing;
exhausted packs are excluded from cached release selection. Browser direct checks
do not treat Novi's stereo conversion output setting as an audio decoder limit.
Rejection diagnostics include stable source identity, container, audio facts and
planner reasons, without provider URLs or account credentials.

## Server-wide delivery setting

System Settings → TorBox contains **Enable TorBox direct streaming**, enabled by
default. Its information button explains bandwidth costs, compatible-copy recovery,
credential visibility and the effect on current streams. Changes require Save;
unsaved edits and save errors remain visible.

`GET/PUT /api/v1/admin/torbox/settings` is administrator-only and stores the
nonsecret `directStreamingEnabled` boolean under
`torbox.playback.directStreamingEnabled` in `server_settings`. Missing values keep
direct streaming enabled. It does not change TorBox credentials or the separate
client-key-exposure opt-in, and does not require a new migration or restart.

The playback-info API enforces disabled mode even if a client requests direct
playback. Watch resolution supplies the mode to the player before startup;
acquisition stops applying direct-only gates when disabled. New sessions use Novi's
existing proxy/remux/transcode paths. Existing direct sessions may still renew their
URLs until stopped. Explicit Novi fallback remains available with the toggle on.
Local assets, offline downloads and imports retain their delivery paths.

TorBox-tab raw-file previews resolve a JSON URL through POST on the existing
TorBox stream route, honoring the same setting and credential policy. Its GET
endpoint remains the explicit guarded proxy for downloads and Novi routing.


## Non-disruptive link renewal

The provider-HLS cache deadline is Novi's conservative 15-minute deadline, not a
verified TorBox expiry. The existing five-minute lead schedules preparation after
10 minutes. Preparation now caches a standby URL in memory without changing the
active session delivery or reattaching the video. It does not make the active URL
permanent and cannot guarantee uninterrupted playback when the provider itself
expires or stalls a stream.

On a connection error, reconnect uses the standby URL if its session and deadline
still match; otherwise it obtains another URL. Position and pause intent survive
activation. The standby retains its original preparation deadline rather than
receiving a fresh lifetime when consumed. A required reconnect arriving during
preparation shares the in-flight operation and activates its result once. Source
changes and closing playback clear the standby and invalidate late responses.

Background failures retry preparation without stopping healthy playback. A
connection failure still has one reconnect attempt; at least three seconds of
advancing, playable, non-seeking video are required before another failure can
earn a new attempt. This preserves bounded recovery from a persistently bad link.
Native HLS remains browser-controlled; this change does not tune its segment buffer.

Diagnostics distinguish `link-refresh-start`, `link-prepared`, `link-activated`
and `link-refresh-failed`. No signed URLs enter durable logging. Routine samples
are two minutes apart with a 180-event client cap below the server's 200-event cap,
leaving room for renewal and stall evidence in two-hour sessions. Active uploads
and progress heartbeats use ordinary fetch; page-exit uploads use keepalive only
when exposed by the browser. This improves old-browser compatibility but does not
yet establish why the earlier TV diagnostic uploads were absent.

Validation includes standby/session/deadline isolation, unchanged healthy delivery
identity, pause and offset restoration, simultaneous required/background requests,
provider failure, stale source-switch responses and two-hour diagnostic budgets.
Physical LG TV acceptance of long-play buffering remains a preview check.
