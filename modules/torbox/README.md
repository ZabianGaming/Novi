# TorBox acquisition module

Owns TorBox authentication, health checks, and validated magnet submission.
The API key and magnet URI never appear in client-visible results or logs.

- API: `GET /api/v1/acquisition/torbox/health`
- API: `POST /api/v1/acquisition/torbox/downloads`
- API: `GET /api/v1/acquisition/torbox/downloads`
- API: `GET /api/v1/acquisition/torbox/streams/{torrentId}/{fileId}`
- Capability: cached or uncached torrent submission
- Cloud playback: private byte-range proxy after TorBox reports the file ready
- Progressive reads: not advertised while the TorBox download is incomplete
