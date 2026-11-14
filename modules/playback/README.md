# Playback and progress

Resume checks owned server history and the saved exact source before new
acquisition. It verifies availability, carries the server-saved position across
devices, and checks TorBox media facts against the registered device before direct
delivery. Incompatible files offer Novi routing for the same source; temporary
provider failures do not cause a replacement search. See
`docs/playback/torbox-direct-connect.md` for the resume contract and validation limits.

Owns authenticated, per-user resume and completion state. The browser keeps a
local copy for offline/degraded operation and reconciles it with the server by
stable title/episode key. The newest update wins. Provider URLs are never part
of progress records; history retains stable Novi watch links. TorBox video sessions
default to direct CDN delivery, with an explicit "Try streaming through Novi" option
for the original-file proxy or compatible HLS.

Local assets attempt Direct Play first. If the browser rejects the source,
Novi switches to authenticated HLS. One FFmpeg job is shared per asset: H.264
video is remuxed when possible, incompatible audio is converted to AAC, and
other video is converted to H.264. Safari uses native HLS while other modern
browsers use hls.js.

When the viewer selects Novi routing, TorBox files incompatible with web/mobile
direct play can use the same H.264/AAC HLS mode. The server resolves one provider URL and shares a
single normalization job and its segments across concurrent viewers.

### iPhone HEVC delivery correction (2026-10-10)

Device-aware sessions preserve supported HEVC video and convert incompatible
audio to AAC. These copies now use fragmented MP4 HLS (`hvc1`, `init.mp4`,
`.m4s` segments), as required by Apple's native player. The master playlist
does not label copied HEVC as AVC. Artifact requests wait for initial output
for remux/audio conversions as well as video conversions, and growing copy
playlists explicitly start at the beginning instead of the moving live edge.
The plan compatibility version changed to avoid reusing the old TS artifacts.

Verified with a real HEVC Main 10 FFmpeg regression test and the affected
TorBox episode over MSI's Tailscale HTTPS address: first fragment arrived in
approximately two seconds and decoded successfully on the server. Physical
iPhone playback and cellular buffering still require a device retest.

### Mobile startup and surface taps (2026-10-10)

Blocked autoplay now shows "Tap Play to start playback" instead of a buffering
spinner. Both Play buttons call the media element immediately within the click
handler, preserving Safari's user activation. Touch background taps only toggle
the control overlay; desktop double-click fullscreen behavior is preserved.
Interactive controls have separate click targets. The paused overlay can also
be hidden without restarting playback.

Verified autoplay denial followed by center-button playback in the browser at
390 x 844, plus regression tests for repeated touch taps and synchronous play
requests. Eight focused tests, TypeScript, and player lint checks pass; native
iPhone gesture behavior still needs the owner's device retest.

### Title playback and stale output correction (2026-10-12)

Watch/Resume now mounts a player overlay and primes its video element during
the original button tap, before acquisition awaits. The source then attaches to
that same element. The dialog remains closed while availability/preparation
status appears on the title page; it opens after a ready file and playback props
are resolved. Preparation can be cancelled without entering playback.
Launchers live with their action components so they also work
after client navigation. Close preserves the title page and its original Back
destination. Pending preparation is cancelled when the overlay closes. Direct
watch links retain the manual Play fallback if browser autoplay is denied.

Completed worker jobs now regenerate when required cached playlists or fMP4
initialization files are missing. Cache cleanup preserves running jobs and jobs
with subscribers or artifact requests. Artifact responses wait for nonempty
initial output, avoiding a zero-byte initialization-file race.

Verified with focused gesture/cancellation/navigation tests, real FFmpeg cache
regeneration tests, and a fresh TorBox desktop session: The Pitt S1 E1 started
from its title button without another Play tap and played beyond 90 seconds.
Physical iPhone autoplay still requires an owner retest.

The web player requests embedded subtitles off because its CC controls render a
separately discovered English WebVTT track. This avoids accidentally selecting
PGS picture subtitles and requesting an unimplemented burn-in pipeline. Other
clients requesting burn-in receive `409 subtitle_burn_in_unavailable` before a
session is created. Validation/authentication/unsupported session errors stop
with their detail instead of falling back into legacy playback reconnects.
The affected Fellowship of the Ring file resumed from its saved position and
played continuously for more than a minute in desktop verification.
