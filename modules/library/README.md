# Local media library

Owns the self-hosted device-storage boundary. The Node media worker binds only
to loopback, downloads sequentially into a staging directory, verifies that
video and audio streams exist with FFprobe, calculates SHA-256, and atomically
renames the verified file into its final library directory. Signed provider
URLs are never persisted.

- Web-to-worker endpoint: `NOVI_MEDIA_WORKER_URL`
- Optional shared secret: `NOVI_MEDIA_WORKER_TOKEN` (required in production)
- Device root: `NOVI_LIBRARY_ROOT`, default `.novi/library`
- Public API: `/api/v1/library/assets` and authenticated range playback
- Failure behavior: the module degrades independently; TorBox and browsing stay available
