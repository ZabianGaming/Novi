# Local torrent curation

The first implementation scans locally and records proposed picks. Use Node 22
or newer and install Novi's dependencies. Set `TVDB_API_KEY` in the local
environment or `.env.local`. Set `SUPABASE_URL` and `SUPABASE_SECRET_KEY` for
the project that holds the user playlists. The scanner reads only media IDs
and types from that project's playlist items. Use `--skip-user-playlists` for
a run with only the built-in public playlists and TVDB popularity.

`TORBOX_API_KEY` enables read-only cache and file-list checks. This is needed
to verify packs. The scanner also uses the built-in video indexers and any
enabled Torznab connectors in local `NOVI_INDEXERS_JSON`.

```powershell
npm run curate:torrents -- scan --preset standard --max-titles 10
npm run curate:torrents -- report
npm run curate:torrents -- scan
npm run curate:torrents -- scan --retry --max-titles 10
```

The first scan snapshots the queue and cutoff date. The queue includes
playlist titles followed by up to 500 popular movies and 500 popular shows
by default. `--per-type` adjusts the popularity quota for a new queue.
`--max-titles` limits the number processed per invocation. Run the same
command again to continue from the last completed title. `--retry` also
retries targets with provider failures or missing selections. Use a different
`--db` path for a fresh snapshot or a different preset.

Standard maps to Novi's Balanced preset. Compact and Cinema are also available.
The scanner prefers a verified show pack, then a verified season pack, then
episode matches. A show pack's coverage applies to the aired episodes in the
snapshot. Movie packs list the collection members verified in the file list.
Uncached standalone candidates need at least three reported seeders. The
current scan accepts indexer results with a v1 magnet and verifies packs with
TorBox's cached file metadata.

The default SQLite database is `.novi/torrent-curation.sqlite`. Treat the
database and JSON report as private because they contain magnets and playlist
title IDs. This phase only reads provider and playlist data. Supabase publishing,
scheduled upgrade scans, optional cache submission, and playback lookup are
subsequent implementation phases.
