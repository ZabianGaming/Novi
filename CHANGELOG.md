# Changelog

## 2026-10-12 — Family development update

### Browsing and organization

- Added account-owned playlists, title-page playlist selection and playlist backups.
- Added ordered movie collections, related recommendations and optional TMDB
  recommendations with attribution.
- Reduced the homepage feature's height, wrapped long card titles, enlarged mobile
  navigation and kept catalog navigation available on title pages.
- Redesigned title pages around Watch/Resume, Watchlist and Playlist actions, with
  compact overviews, season selection, episode cards and expandable management controls.
- Preserved absolute episode numbers in the redesigned episode metadata.

### Playback

- Corrected pause/resume and quality planning, added fullscreen surface gestures,
  15-second seeking, readable control gradients and centered close icons.
- Corrected iPhone HEVC delivery to fragmented MP4 HLS and improved initial artifact
  availability. Regenerate completed jobs whose cached output was removed.
- Preserve the initial Play tap through asynchronous preparation. Keep preparation
  status and cancellation on the title page; open the player when a file is ready.
- Closing playback preserves the title page's original Back destination. Touch
  background taps show/hide controls without pausing.
- Keep web captions on the external English WebVTT path; unsupported embedded
  subtitle burn-in returns an actionable error instead of a reconnect loop.
- Added bounded, session-owned browser diagnostics and initial/slow/failed artifact
  response diagnostics, without signed source URLs or credentials.

### Acquisition and deployment

- Prefer local/ready files, then suitable cached TorBox releases, then unfinished
  or fresh downloads. Retain title, episode, language and release-quality matching.
- Support per-machine Vite hostname allowlists for private HTTPS access.
- Added the family goals document and updated implementation/deployment specs.
- Recorded automatic commit-and-push delivery for future completed requests on
  `codex/local-backend`.

### Validation and remaining checks

- Full pre-push build and all 559 regression checks passed, along with TypeScript
  and scoped lint checks. Desktop and mobile-size browsing/playback were verified.
- Physical iPhone retesting is still required for Safari-specific startup and
  buffering behavior. Hardened family authentication and public deployment remain
  roadmap work; this update does not enable public access.
