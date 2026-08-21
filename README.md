# Novi

Novi is a private, modular media platform that unifies browsing, playback,
requests, acquisition automation, subtitles, and audiobooks behind one
cinematic interface.

This repository currently contains the Phase 0 foundation and the first metadata provider slice:

- a typed module manifest and registry;
- dependency validation and enabled/degraded/disabled lifecycle states;
- `GET /api/v1/capabilities` for capability-aware clients;
- machine-readable architecture, API, event, and acceptance contracts;
- the responsive Novi web shell.
- server-authenticated TheTVDB API v4 series search with normalized results.
- built-in Generic Torznab/Newznab definitions and federated indexer search.
- a Prowlarr-style indexer manager with device-local enablement preferences.
- Sonarr/Radarr request routing and TorBox torrent submission with server-only credentials.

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

Content requests use `SONARR_*` and `RADARR_*` server configuration. Series are
looked up by TVDB ID and movies by TMDB ID; Novi can use explicit root-folder
and quality-profile settings or discover the first configured option. TorBox
uses `TORBOX_API_KEY` and accepts validated magnet submissions through a
server-only adapter.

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
