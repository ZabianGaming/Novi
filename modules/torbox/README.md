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
- Cloud playback: private byte-range proxy after TorBox reports the file ready
- Progressive reads: not advertised while the TorBox download is incomplete
