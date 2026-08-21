# TorBox acquisition module

Owns TorBox authentication, health checks, and validated magnet submission.
The API key and magnet URI never appear in client-visible results or logs.

- API: `GET /api/v1/acquisition/torbox/health`
- API: `POST /api/v1/acquisition/torbox/downloads`
- Capability: cached or uncached torrent submission
- Progressive reads: not advertised while downloads are incomplete
