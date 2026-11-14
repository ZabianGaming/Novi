# Playback quality

Compact, Balanced and Cinema are the shared quality definitions. Administrators
edit their quality and size weights in System Settings → Providers → Playback
quality. Users select a definition in User Settings → Streaming profile; Advanced
contains the personal target size and HDR preference.

The same weights rank indexer candidates, ready TorBox copies and files within
multi-version downloads. Compatible cache hits still beat uncached preferred
releases; title/episode/language checks and anime audio tiers remain separate.

Definitions use `search_profiles` locally or `novi_search_profiles` in Supabase
when `NOVI_POLICY_STORE=supabase`. Account
choices live in Supabase `user_metadata.novi_streaming_profile`. Old resolution
IDs normalize to named profiles without losing advanced settings. Existing
`user_search_profiles` assignments serve only as defaults for accounts without
saved streaming metadata; the old assignment PATCH endpoint returns 410.

The `/api/v1/profiles/search` path and internal module ID remain stable. System
weight editing requires an administrator; account selection updates only the
signed-in user. Shared names/defaults live in `playback-quality.ts`.

See [streaming profiles](../../docs/playback/streaming-profiles.md) for scoring and storage.
Cloud policy authority requires migrations 007/008; see the cloud migration
guide for preserving weights before default seeding. Account metadata itself
needs no new migration.
