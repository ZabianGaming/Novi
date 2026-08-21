# Indexer search module

Owns the built-in provider definition catalog and federated Torznab/Newznab search. It normalizes RSS/XML results and never exposes indexer API keys to clients.

- Depends on: `core`
- Environment fallback: `NOVI_INDEXERS_JSON`; UI credentials use `NOVI_CONFIG_ENCRYPTION_KEY`
- Commands: `ConfigureIndexer`, `EnableIndexer`, `DisableIndexer`, `SearchIndexers`
- Publishes: `IndexerSearchCompleted.v1`
- API: `GET/POST/PATCH/DELETE /api/v1/indexers/configurations`, plus `/definitions`, `/health`, and `/search?query=`
- Failure behavior: one provider failure is reported without discarding results from healthy providers
- Local checks: `npm test`

Built-in definitions are configuration templates, not active third-party services. Administrators must supply authorized endpoints, credentials, category allowlists, and any required terms acknowledgement.

Novi does not vendor Prowlarr's upstream Cardigann YAML collection. The catalog
supports unlimited administrator-provided metadata definitions, while only
native Torznab/Newznab and compatible proxy entries can execute searches today.

The web manager includes 1337x, AnimeTosho, Isohunt2, LimeTorrents,
ThePirateBay, TorrentDownloads, and Torrentio as install-ready definitions.
Each Cardigann definition becomes operational when an administrator connects
its authorized bridge as a Torznab feed. Enabled state and encrypted credentials
are authoritative server settings rather than browser preferences.
