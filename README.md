# Novi

Novi is a private, modular media platform that unifies browsing, playback,
requests, acquisition automation, subtitles, and audiobooks behind one
cinematic interface.

This repository currently contains the Phase 0 foundation and the first content-browser slices:

- a typed module manifest and registry;
- dependency validation and enabled/degraded/disabled lifecycle states;
- `GET /api/v1/capabilities` for capability-aware clients;
- machine-readable architecture, API, event, and acceptance contracts;
- a cinematic, responsive content browser with real Trending and New rails;
- server-authenticated TheTVDB API v4 movie/series discovery, search, and title details;
- device-local watch history and personalized recommendations;
- seven enabled native public-indexer adapters plus Generic Torznab/Newznab search;
- a Prowlarr-style Settings UI with encrypted, server-persisted provider configuration;
- Watch Now indexer selection, TorBox submission, and private player handoff;
- English-normalized TheTVDB title and episode metadata;
- source-independent English subtitle resolution from TorBox sidecars and OpenSubtitles;
- durable Request records and private hosted-library storage for completed imports.

## Start locally

Requires Node.js 22.13 or newer.

```bash
npm install
npm run dev
```

Then open `http://localhost:3000`.

Copy `.env.example` to `.env.local` and provide `TVDB_API_KEY`. Add
`TVDB_SUBSCRIBER_PIN` only when the selected TheTVDB access model requires it.
Secrets are read only by server routes and are never returned to the browser.

1337x, AnimeTosho, Isohunt2, LimeTorrents, ThePirateBay, TorrentDownloads, and
Torrentio are built in and enabled by default. The Settings UI can enable or
disable each adapter and reports per-provider failures without discarding healthy
results. Generic authorized Torznab/Newznab endpoints remain supported through
the UI or `NOVI_INDEXERS_JSON`.

TorBox uses `TORBOX_API_KEY` for validated magnet submission, sanitized queue
status, and private byte-range streaming once TorBox reports a file ready.
Novi reuses temporary provider links, limits upstream concurrency, merges
simultaneous requests for the same 4 MiB segment, and retains those segments in
private storage for 24 hours. Multiple viewers therefore share Novi-cached bytes
instead of creating a TorBox connection per device. Signed provider URLs and
credentials never reach the browser.

Novi always requests English catalog translations from TheTVDB. During playback,
it enables embedded tracks, checks the TorBox release for an English `.srt` or
`.vtt` sidecar, then uses SubDL and optionally OpenSubtitles. Set
`SUBDL_API_KEY` for the preferred external provider; `OPENSUBTITLES_API_KEY`
remains an optional secondary fallback. Downloaded tracks are converted to
WebVTT and cached in private Novi storage so repeat playback does not spend
another provider download.

Selecting a movie or series opens its full details. Watch Now searches enabled
native and Torznab providers, submits the best seeded torrent to TorBox, waits for a ready
file, and opens Novi's private player. Request performs the same search but
retains a durable acquisition record and imports the ready file into Novi's
configured library storage. Watch history remains private to the active device.

The hosted build uses private object storage because Cloudflare Workers do not
have a durable device filesystem. The library-storage contract is intentionally
separate so the self-hosted runtime can map it to an administrator-selected
device path without changing request behavior.

The install-ready catalog includes native provider adapters, Torznab/Newznab, plus compatibility
presets for Prowlarr, Jackett, and NZBHydra2. Administrators can add unlimited
metadata-only definitions with `NOVI_INDEXER_DEFINITIONS_JSON`. Cardigann
definitions remain catalog-only until Novi has the isolated runtime needed to
execute arbitrary login, parsing, and anti-bot rules safely.

## Validate

```bash
npm test
```

## Add a feature module

1. Add a module directory with a manifest and README.
2. Register its manifest in `modules/registry.ts`.
3. Document it in `architecture/modules.yaml`.
4. Add or version any public API/event contracts.
5. Add a cross-module scenario and contract tests.

Modules communicate through published commands, events, APIs, and feature
flags—not private module state. See `architecture/decisions/0001-modular-monolith.md`.
