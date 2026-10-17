# Account streaming profiles

Open **Profile dropdown → User Settings → Streaming profile** to choose Compact, Balanced or Cinema. Under the default-collapsed **Advanced**
section, adjust target size in decimal GB per hour, plus **Auto**, **Prefer SDR**, or **Prefer HDR**.
Save applies to future file selection, including
offline-download preparation. It does not change a stream already playing.

| Preset | Default target |
| --- | --- |
| Compact | 0.6 GB/hour |
| Balanced (default) | 1 GB/hour |
| Cinema | 4 GB/hour |

The target can be changed from 0.25 to 10 GB/hour. At the default, a 60-minute
episode targets about 1 GB and a 180-minute movie about 3 GB. Size is a preference,
not a cap; a cached copy twice the target (or larger) is still usable.

## Selection rules

1. A verified compatible local file remains immediately available.
2. Ready matching TorBox copies use the selected system profile’s quality/size
   weights and runtime-based target. A near-sized copy whose score is at least
   85% of the theoretical maximum starts immediately (size bounds are ignored
   when the size weight is zero). Otherwise Novi checks indexer-discovered cached alternatives
   and replaces the ready selection only when an alternative fits better.
3. A suitable cached compatible release always beats an uncached release, including when the
   cached choice exceeds the size target or differs from the preferred resolution.
   Matching title/year/episode, language and payload safety checks still apply.
4. Within a cache tier, scoring combines higher-resolution utility with closeness
   to target size, using the administrator’s selected profile weights. Neither
   criterion is a hard cap, and extremely small releases are not automatically preferred. Existing
   compatibility/source/seeder scoring breaks close ties; anime audio tiers remain.
5. An available TorBox copy is retained if cached discovery fails or only uncached
   alternatives exist. Fresh acquisition happens only without an available copy
   or suitable discovered cache hit. The existing bounded cache search still checks
   up to 100 ranked results and resolves at most 12 torrent/page sources.

TVDB movie/episode runtimes are carried through startup, retry and polling. When
runtime is absent, the estimate is 120 minutes for a movie or 45 for an episode.
Season-pack totals are divided by the known season episode count before comparison;
without that count the pack's per-episode size is treated as unknown. TorBox's
actual selected file size is used for ready copies, including multi-version packs.
Samples, trailers and audio extras are excluded when main video files are present.

## Account storage

Preferences live in the authenticated user's Supabase `user_metadata` under
`novi_streaming_profile`. No SQL migration is required. User metadata is suitable
for this personal preference; authorization continues to use server-only app
metadata. The profile API updates only the signed-in user and accepts no target
user ID. Current metadata is read for profile pages and streaming decisions, so
changes work across existing sessions/devices. Provider failures do not silently
reset preferences. Missing or invalid stored settings use Balanced. Legacy 720p/1080p/2160p IDs
normalize to Compact/Balanced/Cinema while retaining target size and HDR choice.
An account without saved streaming metadata retains its old local assigned default
until it saves a choice in User Settings. Explicit account choices take precedence.

## HDR / SDR selection

- Auto (the default for existing accounts) prefers supported HDR formats on an
  HDR-capable browser/display and SDR otherwise. Prefer SDR excludes labelled or
  verified HDR. Prefer HDR favors supported HDR but allows SDR fallback; it does
  not force HDR on an SDR-only device.
- The browser refreshes its device registration before Watch Now. Acquisition
  reads that account's registered capabilities; a device belonging to another
  account cannot be used. Missing capabilities take the conservative SDR path.
- Release names guide initial selection. Known incompatible HDR is excluded
  before cache discovery. Among compatible cache hits, HDR preference comes before
  resolution/size fit. An oversized cached SDR release still beats uncached HDR.
- Selected ready files are probed before opening playback. Transfer characteristics
  identify HDR10/PQ and HLG; Dolby Vision side data distinguishes incompatible
  profiles from a compatible HDR10 base layer. Ten-bit SDR is not assumed to be HDR.
  Probe facts override filename labels. Missing/unlabelled facts remain unknown,
  not a guarantee of SDR; classification and browser capability detection are best effort.
- Format facts are cached in server memory for five minutes (maximum 200 entries).
  Probe handles are released; this does not create a converted media copy.
  An incompatible file is returned as a rejected source and excluded throughout
  the bounded startup/polling retry sequence, including individual season episodes.
  Background library acquisitions without a playback device retain their prior policy.
- HDR sources requiring unsupported video conversion (codec, resolution or bitrate)
  are skipped in favor of another compatible copy. Audio conversion or remuxing can
  still be necessary. Playback setup rejects known incompatible HDR and known HDR
  video-transcode plans instead of running an unimplemented tone mapper. Older/direct
  watch links can therefore show a message asking for a new Watch Now selection.

No Supabase SQL migration is needed: `hdrPreference` extends the existing account
metadata, and old two-field profiles normalize to Auto without losing quality/size.
Restart the media worker after updating to enable Dolby Vision probe fields; the
web application must also load the updated build. Verify Auto on real SDR and HDR
devices before relying on automatic browser HDR detection.

System Settings → Providers → **Playback quality** edits the same Compact,
Balanced and Cinema definitions used by User Settings. These weights now drive
indexer ranking, existing TorBox copies and individual-file selection. They are
loaded from the server on each selection; client-supplied weights are not trusted.
Definitions use the selected policy store: local configuration tables, or
Supabase with `NOVI_POLICY_STORE=supabase` after migrations 007/008. Cloud
definitions require a separate Supabase backup; local Config Backups do not cover
them. Account choices remain in Supabase metadata without a new account migration.
The old per-user assignment UI is removed and its PATCH API returns 410, directing
users to User Settings. Existing assignments remain only as compatibility defaults.
Autonomous library/retention searches use Balanced and the runtime estimate;
queued background work has no individual viewer account. Local media already
stored is not removed or replaced by changing a streaming preference.

## Validation

- `tests/streaming-profiles.test.mjs`: runtime scaling, profile resolution, cached
  oversized fallbacks, multiple cache hits, pack normalization and invalid values.
- `tests/streaming-profile-api.test.mjs`: owned preference writes, separate users,
  current metadata with a stale device token, ready-copy selection and preserving
  a cached oversized copy without fresh acquisition.
- Desktop/390px browser fixture: presets, target editing, save/discard feedback and
  no horizontal overflow. Fixtures and screenshots remain ignored under `.novi`.

## Unified playback quality — 2026-10-16

The main score is `resolutionUtility × qualityWeight × 10 +
sizeFit × sizeWeight × 10`, plus device-aware HDR preference. Resolution utility
ranges from SD (0.22) through 720p (0.48), 1080p (0.76) and 4K (1). Size fit peaks
at the user's runtime-scaled target and decreases in either direction. Existing
compatibility/source/seeder scoring remains a small tie-breaker, and anime audio
tiers and title/language/device eligibility remain unchanged. Cache availability
is evaluated before these preference tradeoffs.

Admin slider changes apply to the next selection for every account using that
profile; they do not alter a running stream or reset personal Advanced options.
Profiles describe tradeoffs rather than fixed resolution limits.


## Recovery after an HDR playback failure

Auto uses the browser's advertised HDR and codec support. An individual HDR file
can still fail native decoding. When its compatible-video retry would require
unsupported HDR conversion, the player searches once for an SDR replacement for
that playback attempt. This temporary restriction follows acquisition polling and
retries; it does not write to the account's saved dynamic-range preference.

The failed file stays excluded. Playback pins the exact source selected by
acquisition instead of selecting another source for the same catalog item. A
replacement retains movie/episode identity and position, resets file-specific
audio selection, and updates subtitles and the saved playback URL after adoption.
Compatible video mode remains active across subsequent quality/audio changes.
Closing the player cancels recovery. If no playable SDR replacement can be found,
the player stops with an error instead of automatically restarting the search.

`tests/sdr-recovery.test.mjs` covers selection identity, cancellation, failed-source
exclusion and local source mapping. The streaming-profile API tests verify a
temporary SDR override for an HDR-capable account, exact-source session creation,
position preservation, unchanged saved preferences and the HDR conversion guard.
