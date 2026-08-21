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
- built-in Generic Torznab/Newznab definitions and federated indexer search.
- a Prowlarr-style Settings UI with encrypted, server-persisted provider configuration;
- Watch Now indexer selection, TorBox submission, and private player handoff;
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

Indexer definitions are built in but inactive by default. Configure authorized
provider endpoints through `NOVI_INDEXERS_JSON`; see `.env.example` for the
schema. Each provider is searched independently and a provider failure does not
discard healthy results.

TorBox uses `TORBOX_API_KEY` for validated magnet submission, sanitized queue
status, and private byte-range streaming once TorBox reports a file ready.
Signed provider URLs and credentials never reach the browser.

Selecting a movie or series opens its full details. Watch Now searches enabled
Torznab providers, submits the best seeded torrent to TorBox, waits for a ready
file, and opens Novi's private player. Request performs the same search but
retains a durable acquisition record and imports the ready file into Novi's
configured library storage. Watch history remains private to the active device.

The hosted build uses private object storage because Cloudflare Workers do not
have a durable device filesystem. The library-storage contract is intentionally
separate so the self-hosted runtime can map it to an administrator-selected
device path without changing request behavior.

The install-ready catalog includes native Torznab/Newznab plus compatibility
presets for Prowlarr, Jackett, and NZBHydra2. Administrators can add unlimited
metadata-only definitions with `NOVI_INDEXER_DEFINITIONS_JSON`. Cardigann
definitions remain catalog-only until Novi has the isolated runtime needed to
execute their login, parsing, and anti-bot rules safely.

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
