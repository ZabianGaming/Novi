# TorBox acquisition priority

Implemented 2026-10-12 for Watch/Resume and torrent acquisition:

1. Verified local file.
2. Ready, playable copy already in the current TorBox account; compare cached
   alternatives when it is outside the user's streaming target.
3. Suitable cached release from the configured indexers' results.
4. Existing unfinished download, when no cached alternative is found.
5. Fresh download of the highest-ranked suitable release.

Title/year/episode, language, unsafe-payload and rejected-release filters run
before cache selection. Account streaming preferences determine the best release
within the cached group. Cache membership is queried through TorBox's documented
`torrents/checkcached` endpoint; cache-selected additions use
`add_only_if_cached=true` to avoid unexpectedly downloading an expired cache hit.

The default streaming target is 1080p at about 1 GB/hour. Cached oversized or
different-resolution releases still beat uncached ideal releases. Existing ready
copies remain usable if better cached discovery fails. See
[streaming profiles](streaming-profiles.md) for runtime and account preferences.

Checks cover up to 100 ranked candidates. Magnets are checked in batches without
fetching indexer pages. Up to 12 higher-ranked torrent/page sources are resolved
in groups of four; torrent files use the SHA-1 of their original bencoded info
dictionary. Sources outside that bounded search can still be selected as the
normal fresh-download fallback. Novi checks discovered hashes, rather than
searching TorBox's entire cache by movie name.

An unfinished download no longer stops the client at the account-check phase.
Cache discovery runs once when starting playback; polling then follows the
selected job. If cached discovery fails while an unfinished copy exists, Novi
keeps waiting for that copy. Existing downloads are never deleted or cancelled.

Validation: cache priority/hash/API tests and existing matching contracts/matrix,
TypeScript, and scoped lint. Provider responses are mocked; no live account
downloads were added for validation.
