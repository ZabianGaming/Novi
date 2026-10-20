# Conservative format selection and browser-verified direct playback

Branch: `conservative-direct-playback`, based on `main`.

## System preference

System Settings -> Playback quality now includes **Prefer more conservative video
formats**, enabled by default. It favors broad format hints such as H.264, SDR,
AAC and MP4 when ranking TorBox copies and new release candidates. It is a
preference, not a promise that release names describe the actual file correctly.
Existing title/year/episode/language matching and cached-source behavior remain.

Turning it off removes that general format-ranking bias so quality and size
preferences can lead selection. It does not enable conversion or change the
separate TorBox direct-streaming setting. Users hosting a media worker can still
choose Novi routing for remux/transcode. Explicit compatible-download preferences
and recovery attempts can narrow their own selections independently.

The preference is stored in the existing `playback.architecture.settings` JSON
under `preferConservativeFormats`. Missing or malformed values default to true;
only boolean false opts out. No schema migration is needed. The admin-only PATCH
on `/api/v1/admin/playback/settings` changes only this boolean and preserves encoder
settings. Existing PUT clients preserve the preference when they omit it. Cloud
settings use the existing Supabase authority; no second browser preference is
created. UI has load/retry, unsaved, save/error and discard states.

## Direct paths without mandatory probing

Ready direct TorBox acquisition/download sources bypass local FFprobe in
`verifyWatchDynamicRange`. Direct playback-info creates sessions without opening
worker handles, including resume and replacement sessions. Provider/source/device
ownership, readiness and credential-exposure checks are preserved. Original-file
download issuance still goes directly to TorBox without staging or conversion.

Browser capabilities, release names/extensions and existing source facts guide
selection. Actual direct compatibility is determined by the device attempting
playback. Existing facts are not overwritten with guessed codecs, and unknown
metadata is not advertised as verified. Removing preflight inspection reduces
certainty before an offline file is saved; VLC can support formats Safari cannot.

FFprobe remains for local-library verification and for playback explicitly routed
through Novi, where the conversion planner needs actual stream facts. Optional
embedded-subtitle extraction can also still use the local worker; its existing
sidecar/external-provider fallback remains. This change does not migrate hosting,
disable all worker endpoints, or remove server-side media features.

## Recovery behavior

- Native browser decode/unsupported-source errors (media error codes 3/4) trigger
  a search for another direct TorBox file. Keep the captured position and title/
  episode identity; do not automatically turn on Novi conversion.
- Allow at most three automatic source changes per playback/retry cycle. Carry
  every failed file exclusion into each subsequent acquisition and reject a
  returned source that was already excluded. Exhaustion exposes the existing
  manual retry/Novi-fallback controls rather than looping.
- Network errors and startup timeouts can refresh the direct URL once, then show
  recovery controls. They do not initiate torrent replacement searches. Provider,
  authentication, ownership and credential-policy failures remain distinct.
- Supabase progress, viewing-history and measured-watch-time collection are
  unchanged. A replacement starts at the captured offset; edition differences
  can still require a manual seek.

## Verification and remaining device check

Tests cover default/false handling, admin authorization, partial updates preserving
encoder values, server-authoritative ranking, UI save/discard/error states, direct
selection/resume without probes, preserved local-library behavior, bounded repeated
file exclusions, cancellation and positional/episode continuity. Desktop/mobile
synthetic renders of the real preference component and stylesheet were inspected
at 1280, 390 and 320 pixels with no horizontal overflow.

Physical iPhone/iPad testing should confirm a real unsupported file triggers
replacement, the new copy resumes at the expected offset, network failures do not
submit replacements, and the preference survives reload. No production provider
submission, hosted schema change or artificial live failure was used for validation.

Validation passed: 979 full-suite tests, 44 final focused checks, production build,
TypeScript and scoped ESLint. Existing build chunk/CSS-emission warnings and the
existing `mobile-featured.tsx` image-element lint warning remain.
