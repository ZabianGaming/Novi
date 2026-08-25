# Local media library

Owns the self-hosted device-storage boundary. The Node media worker binds only
to loopback, downloads sequentially into a staging directory, verifies that
video and audio streams exist with FFprobe, calculates SHA-256, and atomically
renames the verified file into its final library directory. Signed provider
URLs are never persisted.

Files placed in the configured movie or series roots before Novi was installed
are discovered without being moved or renamed. Matching tolerates common media
naming differences (punctuation, joined words, title/year folders, `S01E02`,
`1x02`, and anime absolute numbering), but requires a full normalized title
match and rejects trailers, samples, wrong years, and episode/movie conflicts.
Every match is FFprobe-verified for video and audio before it is registered.
Once registered, it follows the ordinary local playback path and takes priority
over TorBox and indexer acquisition.

Admin-defined movie, series, and audiobook roots are sent directly with
discovery and import work, and the worker persists the validated map beneath
its private state directory. Existing assets therefore resolve against the
same roots immediately after a server restart; root selection does not depend
on the background acquisition tick reaching the web process first.

- Web-to-worker endpoint: `NOVI_MEDIA_WORKER_URL`
- Optional shared secret: `NOVI_MEDIA_WORKER_TOKEN` (required in production)
- Device root: `NOVI_LIBRARY_ROOT`, default `.novi/library`
- Public API: `/api/v1/library/assets`, title availability, and authenticated range playback
- Failure behavior: the module degrades independently; TorBox and browsing stay available
