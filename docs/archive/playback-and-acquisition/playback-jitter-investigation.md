# Windows picture jitter — 2026-10-19

- Owner: Windows desktop browser, picture only; audio continues.
- Recent Minions and Now You See Me 2 sessions used x265/HEVC MP4 releases. Saved Windows profile listed H.264/VP9/AV1, not HEVC. Sessions showed no decode errors or recurring reload loop; buffered/ready state generally remained playable.
- Confirmed code defect: direct acquisition checked container eligibility but ignored known video codec hints. Conservative-format opt-out could therefore select a codec outside the device profile. Resume/direct session creation also bypassed this check.
- Regression boundary: `3767fc7` removed mandatory direct FFprobe verification, which previously checked actual codec/device compatibility. The metadata-based replacement retained only the container gate. Restore codec eligibility without restoring mandatory probing.
- Fix: shared container + codec hint gate across acquisition, saved backups, Resume and direct sessions. Unknown codec names retain browser validation. Direct session mismatch returns structured replacement-required 409; Novi conversion and offline/VLC downloads retain their existing paths.
- Client: valid HEVC codec strings; bounded MediaCapabilities smoothness estimate for advertised HEVC/AV1 (1080p/30fps/8Mbps sample), cached 5 minutes, maximum 500ms wait. Only explicit unsupported/not-smooth results remove codecs; API errors/timeouts preserve reported support. Power efficiency alone does not disqualify a codec. Profile revision 3 invalidates old shortlist reuse.
- Diagnostics: record dropped frames plus sparse healthy frame samples (first at 10s, then every 30s of progressing playback); preserve event/batch budgets, no source URLs or raw errors.
- Limit: this fixes a verified selection mismatch, not a confirmed complete explanation of the owner's observed jitter. Previous diagnostics lacked dropped-frame counters. Browser smoothness is an estimate, not actual-file verification. Owner retest required; inspect new frame samples if picture jitter remains.
- No mandatory FFprobe, conversion, media staging, household rejection or settings changes introduced.
- Validation: 999 regression tests, production build, TypeScript, scoped lint and whitespace checks passed. Tests cover codec opt-out/device eligibility, capability errors/timeouts/caching, direct-session backstop, Resume and dropped-frame sanitization.

## Retest / observed playback performance

- Switch sequence, 03:47–03:49 UTC Oct 20: TorBox 123317111/1 (H264) smooth, 123317106/2 (HEVC) jittery, 123318762/3 (H264) smooth. H264 samples had zero dropped frames. HEVC dropped 46 of 212 additional frames by the 10-second sample and 63 of 286 by pause; readyState 4 with buffered video. This is observed presentation loss, rather than a repeated source reload or empty network buffer.
- Capability prediction remains optimistic for this HEVC file. It cannot certify actual-file performance, profile/bit-depth or browser/GPU decoder behavior.
- On manual replacement, learn only from a visible, uninterrupted playback interval of at least 8 seconds / 120 frames with at least 12 drops and 10% loss. Reset the baseline at seek, buffering, pause, visibility changes and media replacement. No per-frame polling or additional network calls.
- Direct session response supplies filename/release codec hint without probing. A qualifying replacement avoids HEVC/AV1/VP9 in that browser's playback profile for 7 days using localStorage; acquisition, backups and session backstop receive the updated profile before the next search. Downloads and household conservative preference are unaffected. Smooth replacements, unknown codec hints and H264 do not create codec avoidance.
- No automatic version switch: the owner's button initiates replacement and retains its existing source rejection and resume behavior. Previous, pre-update replacements cannot retrospectively teach the browser. File hints and dropped-frame counters remain imperfect; retest on the affected Windows browser.
- Follow-up validation: all 1,004 tests, production build, TypeScript, scoped lint and whitespace checks passed; existing build warnings retained.

## Cloud preview recurrence — 2026-10-26

- Minions on Windows Chrome used `Minions.2015.1080p.BluRay.x265-RARBG.mp4`.
  After playback began, counters rose from 8 frames / 0 drops to 121 / 24 at
  position 4.84s, then 217 / 45 at 8.88s. Ready state remained 4, without a
  repeated reload or decode-error sequence. This confirms presentation loss;
  it does not identify the underlying decoder/GPU/compositor defect.
- The device still advertised HEVC after capability checks. Earlier browser-local
  codec experience does not carry from the local origin to the preview origin.
  Capability predictions are insufficient to prevent the observed recurrence.
- Profile revision 4 excludes HEVC from Windows Chromium browser playback
  (Chrome/Edge/Chromium/Opera). This is a targeted application compatibility policy,
  not a claim that every Windows device fails HEVC. Other browsers/platforms,
  offline downloads, server conversion and household quality settings retain
  their existing rules. Shared raw/playback registration applies the same policy
  and learned exclusions, preventing background registration from restoring them.
- Existing ten-second diagnostics now persist qualifying codec experience once
  per session, even without manual replacement. Keep visibility/seek/pause/buffer
  resets, bounded storage and manual fallback; do not automatically switch files
  or add timers/network requests. New profiles invalidate prepared selections
  through the existing selection fingerprint and direct-session format backstop.
- Owner retest on the affected preview browser remains necessary. Filename hints
  cannot identify every file; this change does not claim universal jitter recovery.

Reference: [Media Capabilities explainer](https://github.com/w3c/media-capabilities/blob/main/explainer.md)
describes these results as capability estimates; power efficiency alone is not
proof of smooth playback for the selected file.
