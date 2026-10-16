# Playback quality

Compact, Balanced and Cinema are the shared quality definitions. Administrators
edit their quality and size weights in System Settings → Providers → Playback
quality. Users select a definition in User Settings → Streaming profile; Advanced
contains the personal target size and HDR preference.

The same weights rank indexer candidates, ready TorBox copies and files within
multi-version downloads. Compatible cache hits still beat uncached preferred
releases; title/episode/language checks and anime audio tiers remain separate.

Definitions live in `search_profiles` in the configuration database. Account
choices live in Supabase `user_metadata.novi_streaming_profile`. Old resolution
IDs normalize to named profiles without losing advanced settings. Existing
`user_search_profiles` assignments serve only as defaults for accounts without
saved streaming metadata; the old assignment PATCH endpoint returns 410.

The `/api/v1/profiles/search` path and internal module ID remain stable. System
weight editing requires an administrator; account selection updates only the
signed-in user. Shared names/defaults live in `playback-quality.ts`.

See [streaming profiles](../../docs/streaming-profiles.md) for scoring and storage.
No database or Supabase migration is needed.
