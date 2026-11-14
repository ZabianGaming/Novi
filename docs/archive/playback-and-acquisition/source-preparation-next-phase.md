# Prepared sources + recovery

Branch: `conservative-direct-playback`.

## Delivered

- [x] Title-open discovery; resume/next episode after history sync; skip hidden/unreleased pages.
- [x] Play joins/reuses discovery for 2 minutes; bounded speculative work, failed searches retry normally.
- [x] Save up to 3 cached candidates in Supabase, scoped by server/TorBox account/title/episode. Reuse for 6 hours only with matching device/profile/format settings; rerank/recheck before use.
- [x] Background preparation adds cached-only torrents, checks actual file lists, saves file IDs/names/sizes; skips known unsupported containers. No media transfer/probing. Maximum 2 tasks/process, bounded selection rounds; fewer than 3 candidates allowed.
- [x] Prefer existing conservative hints when enabled; preserve opt-out. Compatibility remains inferred until playback succeeds.
- [x] "Try another version": capture position, stop old session, persist household rejection, select backup, resume at offset. Block double clicks; preserve position through failed switches/retries.
- [x] Reject by torrent hash + canonical movie/episode; aliases/new TorBox IDs cannot revive it for that item. Other titles/episodes in a pack remain eligible. No TorBox media deletion.
- [x] Resume skips rejected sources. Player requests background refill after session creation; exhausted choices expose retry/error controls.
- [x] Apply `202610190026_playback_versions.sql`: service-only RLS table/RPC, serialized writes, 3 active rows plus durable rejection tombstones. Preserve SQLite mode. Store no signed/indexer URLs or media.
- [x] Validate shortlist persistence, rejection survival, alias deduplication, account/item isolation, cached-only provisioning, reuse without indexer calls, exact switch offset, duplicate clicks and failed-switch retry.
- [x] Pass 993 tests, production build, TypeScript/lint; inspect actual-component previews at 1280/390/320px without overflow/overlap.
- [x] Owner tested stuttering source -> replacement; accepted jitter recovery as successful. Backup latency/indexer-call benchmark remains separate.
- [x] Promote recent successful versions for the same device/profile after at least 60s visible, advancing playback with <=1% frame drops. Reset on stalls/seeks/pauses/hidden tabs; report once/session through diagnostics.
- [x] Store up to 3 successful hashes per account/item/device profile for 30-day ranking reuse; support Supabase and SQLite. Match current codec, format, HDR and size/quality preferences; rejection always wins. Existing browser-local codec failure learning remains separate from household quality rejection.
- [x] Apply `202610200027_playback_version_success.sql` to hosted Supabase; verify server read access. Pass 1,011 tests, production build, TypeScript/lint and whitespace checks.
- [x] Owner confirmed visible playback emits source-success and persists device/profile evidence.
- [x] Rejection undo/reset: lazy-loaded, collapsed maintenance panel under Title options; individual restore or movie/episode reset. Clear prior promotions for restored copies, preserve active shortlist, recheck compatibility/preferences through normal discovery. Quiet outline controls; episode selector for series.
- [x] No separate downvote/rating system; Try another version remains the rejection control.
- [x] Apply `202610200028_restore_playback_versions.sql`; hosted no-match RPC check, 1,016 tests, final build/TypeScript/lint and desktop/390px previews pass.

## Next

- [ ] Confirm successful version reuse after reopening; measure backup preparation/indexer-call counts.
- [ ] Benchmark cold/warm page-open -> Play; tune cache TTL/concurrency and concurrent-device shortlist replacement.
- [ ] Optional watchlist/next-episode refresh, then bulk catalog (~1,000 titles); measure 50-title pilot first.

Limits: no guarantee every cached candidate plays smoothly; no FFprobe/transcoding or codec facts guessed as verified. Background additions are cached-only; foreground acquisition retains its existing uncached fallback. No hosting migration.
