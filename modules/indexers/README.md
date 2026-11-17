# Indexer search module

Owns native public-provider adapters and federated Torznab/Newznab search. It normalizes JSON, HTML, RSS, and XML results while keeping acquisition sources and credentials server-only.

- Depends on: `core`
- Environment fallback: `NOVI_INDEXERS_JSON`; UI credentials use `NOVI_CONFIG_ENCRYPTION_KEY`
- Commands: `ConfigureIndexer`, `EnableIndexer`, `DisableIndexer`, `SearchIndexers`
- Publishes: `IndexerSearchCompleted.v1`
- API: `GET/POST/PATCH/DELETE /api/v1/indexers/configurations`, plus `/definitions`, `/health`, and `/search?query=`
- Failure behavior: one provider failure is reported without discarding results from healthy providers
- Search cache: shared Supabase results/cooldowns with bounded temporary fallback;
  see [search caching](../../docs/operations/indexer-search-caching.md) for policy and manual migration.
- Local checks: `npm test`

The built-in public adapters are enabled by default and persist their toggles in `native_indexer_settings`. AudiobookBay is a dedicated audiobook-only source adapter and has the highest default priority for audiobook requests. Provider failures are isolated and visible in the Settings test-search status chips.

Novi does not vendor Prowlarr's upstream Cardigann YAML collection. The catalog
supports unlimited administrator-provided metadata definitions. Arbitrary
Cardigann execution remains isolated from the built-in audited adapters.

The web manager includes 1337x, AnimeTosho, Isohunt2, LimeTorrents,
ThePirateBay, TorrentDownloads, and Torrentio as operational definitions.
Torrentio uses IMDb metadata supplied by title pages; its plain-text settings
test reports that metadata requirement. Enabled state and encrypted credentials
are authoritative server settings rather than browser preferences.
