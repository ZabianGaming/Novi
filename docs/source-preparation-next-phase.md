# Next phase: prepared sources + viewer feedback

## Phase 1 delivered: discovery warmup

- [x] Title open warms indexer discovery after 500 ms, after history sync; series use resume/next episode, not every visible episode row. Skip unreleased titles and hidden pages.
- [x] Play joins matching in-flight discovery or reuses results for 2 minutes; actor/title/episode/provider configuration isolation. Current quality/device rules rerank at Play.
- [x] Bound speculative work: 2 searches, 40 entries per server process; foreground work bypasses unrelated congestion. Failed/partial/empty results are not retained.
- [x] Authenticated preparation returns status only; no TorBox submissions, playback links, media reads, FFprobe or schema changes.
- Limits: memory resets on restart; separate server instances do not share cache. Warms search only, not actual-file verification. Supabase shortlist, success promotion and viewer rejection remain below.

## Remaining goals

- [ ] Extend title-open discovery to TorBox availability + actual-file source preparation; movies = selected title, shows = next unwatched/selected episode. Episode changes use separate keys.
- [ ] Extend discovery reuse to completed/in-flight file verification; deduplicate, limit concurrency, reuse fresh results. No page-render blocking.
- [ ] Persist shortlist in Supabase: title/episode identity, torrent hash + file identity, account-scoped IDs, actual filename/size, format evidence, availability/check time, playback outcomes, rejection reason/scope.
- [ ] Target 1 preferred + 2 backups. Prefer cached MP4/H.264/SDR/8-bit/AAC-LC (stereo), <=1080p, normal movie frame rates; respect quality settings and conservative-format opt-out.
- [ ] Distinguish inferred compatibility from device-confirmed playback; unknown metadata stays unknown. No mandatory FFprobe/transcoding.
- [ ] Skip known unsupported containers early; validate actual file/title/episode before selection. Deduplicate alternate listings of the same source.
- [ ] At Play: recheck readiness/ownership/device eligibility, generate fresh direct TorBox URL; stale/missing candidates fall back to existing acquisition. Store no signed URLs; transfer no media through Novi.
- [ ] Promote after sustained advancing playback, not session creation. Device failures remain device/browser-scoped; success cannot override incompatibility, quality preferences or rejection.
- [ ] Add "Try another version": capture position, stop current playback, persist household rejection of exact source file, remove from active shortlist, promote backup, resume replacement at captured position.
- [ ] Keep rejection tombstones so refresh/search/alternate listings cannot reintroduce rejected files. Provide undo/reset for accidental rejection.
- [ ] Refill backups in background after rejection; if no suitable replacement exists, show explicit retry state. Preserve progress/history/watch time; account for edition/duration differences.
- [ ] Later: optional quality downvote + reason (picture/audio/wrong content/subtitles/other). Feedback alone does not interrupt playback; explicit replacement does.
- [ ] Keep format/decode failures separate from network/auth/provider errors. Bound recovery and avoid repeated rejected sources or duplicate submissions.
- [ ] Validate cold/warm page-open -> Play timing, immediate Play during preparation, episode switches, stale cache, concurrent users, cross-device outcomes, durable rejection, replacement resume and exhausted shortlist.
- [ ] Later: refresh watchlist/next episodes, then optional bulk catalog (~1,000 movies); reuse same pipeline. Measure 50-title pilot before scaling; throttle/back off provider calls.

Scope: implement phase 1 on `conservative-direct-playback`; later goals remain planned. No bulk scan, schema migration or hosting change in this phase.
