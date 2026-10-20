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
