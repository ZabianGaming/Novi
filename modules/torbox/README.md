# TorBox acquisition module

Owns TorBox authentication, health checks, and validated magnet submission.
The magnet URI and provider credentials are excluded from logs. The account key
stays server-side by default. Explicit client-key exposure permits it in direct
playback URLs on recognized TorBox CDN hosts for installations with trusted viewers.

- API: `GET /api/v1/acquisition/torbox/health`
- API: `POST /api/v1/acquisition/torbox/downloads`
- API: `GET /api/v1/acquisition/torbox/downloads`
- API: `GET /api/v1/acquisition/torbox/streams/{torrentId}/{fileId}`
- API: `GET/POST /api/v1/acquisition/watch`
- API: `POST /api/v1/acquisition/requests`, `GET /api/v1/acquisition/requests/{requestId}`
- Capability: cached or uncached torrent submission
- Watch Now: checks verified local assets, then scores existing TorBox downloads by title/year/episode, and only searches enabled indexers when neither source matches
- Request: reuses matching TorBox movie/episode jobs before submitting a new release, persists the acquisition, and copies the ready file into configured library storage
- Playback: authenticated sessions return temporary TorBox CDN URLs by default; viewers can explicitly select Novi routing for the original-file proxy or compatible HLS
- Stream guard: coalesces signed-link creation, bounds concurrent connection setup, and opens an account-wide cooldown after the first TorBox CDN rate limit
- Mobile compatibility: native browser controls receive TorBox's original response body, content length, and byte-range headers without repackaging
- Browser direct-play profile: prefers MP4, H.264, and AAC; other containers/codecs automatically use compatible HLS
- Resume safety: every Watch Now or Resume action revalidates the TorBox release; incompatible direct files offer manual Novi routing
- Progressive reads: not advertised while the TorBox download is incomplete
- Torrent file metadata: up to 8 MiB per response, bounded while reading UTF-8 bytes;
  control/link responses retain the 1 MB limit. Large packs keep their complete
  file IDs and names for exact episode and subtitle selection.
- Account listings: oversized pages shrink from the current page size and retry
  at the same offset. Reads remain bounded by 20,000 records, 200 requests and
  32 MiB of cumulative successful metadata; incomplete listings fail explicitly.
- Pagination uses the provider's documented `limit`/`offset` parameters, not an
  assumed file-level pagination option. Single-torrent metadata over 8 MiB still
  fails safely; no stream link is issued without the existing file validation.
- Direct delivery: generated CDN URLs are visible to the browser and renew through an authenticated session endpoint. Key-bearing links require `NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE=true`; otherwise viewers use Novi routing.
- Novi fallback: compatible releases use the guarded proxy; other containers/codecs use a single server-owned FFmpeg connection and shared HLS output for all viewers
- Cache lifecycle: an idle remote transcode stops after two minutes and generated compatibility segments expire after six hours of inactivity
