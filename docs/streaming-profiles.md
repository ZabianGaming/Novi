# Account streaming profiles

Open **Profile dropdown → User Settings → Streaming profile** to choose preferred resolution and target
size in decimal GB per hour. Save applies to future file selection, including
offline-download preparation. It does not change a stream already playing.

| Preset | Default target |
| --- | --- |
| 720p · Compact | 0.6 GB/hour |
| 1080p · Streaming (default) | 1 GB/hour |
| 4K · High quality | 4 GB/hour |

The target can be changed from 0.25 to 10 GB/hour. At the default, a 60-minute
episode targets about 1 GB and a 180-minute movie about 3 GB. Size is a preference,
not a cap; a cached copy twice the target (or larger) is still usable.

## Selection rules

1. A verified local file remains immediately available.
2. Ready matching TorBox copies are ranked by resolution and runtime-based size.
   An existing copy at the preferred resolution and within 25% of the size target
   starts immediately. Otherwise Novi checks indexer-discovered cached alternatives
   and replaces the ready selection only when an alternative fits better.
3. A suitable cached release always beats an uncached release, including when the
   cached choice exceeds the size target or differs from the preferred resolution.
   Matching title/year/episode, language and payload safety checks still apply.
4. Within a cache tier, scoring combines preferred resolution with closeness to
   target size, giving resolution the stronger weight. Extremely small releases are not automatically preferred. Existing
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
reset preferences. Missing or invalid stored settings use the 1080p default.

Legacy owner-managed search profiles remain available as tie-breaking weights.
Autonomous library/retention acquisition uses the default streaming preference
and runtime estimate; it has no individual viewer account. Local media already
stored is not removed or replaced by changing a streaming preference.

## Validation

- `tests/streaming-profiles.test.mjs`: runtime scaling, profile resolution, cached
  oversized fallbacks, multiple cache hits, pack normalization and invalid values.
- `tests/streaming-profile-api.test.mjs`: owned preference writes, separate users,
  current metadata with a stale device token, ready-copy selection and preserving
  a cached oversized copy without fresh acquisition.
- Desktop/390px browser fixture: presets, target editing, save/discard feedback and
  no horizontal overflow. Fixtures and screenshots remain ignored under `.novi`.
