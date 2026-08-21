# TorBox acquisition module

Owns TorBox authentication, health checks, and validated magnet submission.
The API key and magnet URI never appear in client-visible results or logs.

- API: `GET /api/v1/acquisition/torbox/health`
- API: `POST /api/v1/acquisition/torbox/downloads`
- API: `GET /api/v1/acquisition/torbox/downloads`
- API: `GET /api/v1/acquisition/torbox/streams/{torrentId}/{fileId}`
- API: `GET/POST /api/v1/acquisition/watch`
- API: `POST /api/v1/acquisition/requests`, `GET /api/v1/acquisition/requests/{requestId}`
- Capability: cached or uncached torrent submission
- Watch Now: searches enabled Torznab providers, resolves a server-only source, submits to TorBox, and opens the Novi player when ready
- Request: persists an acquisition and copies the ready file into configured library storage
- Playback: a private, byte-preserving range proxy after TorBox reports the file ready
- Stream guard: coalesces signed-link creation, bounds concurrent connection setup, and opens an account-wide cooldown after the first TorBox CDN rate limit
- Mobile compatibility: native browser controls receive TorBox's original response body, content length, and byte-range headers without repackaging
- Browser direct-play profile: prefers MP4, H.264, and AAC and rejects releases advertising Matroska/AVI, HEVC/AV1/Xvid, E-AC-3/AC-3, DTS, TrueHD/Atmos, FLAC, or Opus
- Resume safety: every Watch Now or Resume action revalidates the TorBox release; incompatible files automatically use Novi's shared HLS normalization pipeline
- Progressive reads: not advertised while the TorBox download is incomplete
- Provider isolation: compatible releases direct-play through Novi's guarded proxy; other containers/codecs use a single server-owned FFmpeg connection and shared HLS output for all viewers
