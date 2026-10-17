# Direct TorBox playback

TorBox video sessions default to browser-to-CDN media delivery. Novi authenticates
the viewer, selects the registered source and creates a tracking session, but does
not probe, fetch or convert the video during session creation. The session JSON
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
offers **Try streaming through Novi**. The Info panel also offers this action.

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
