# Indexer search module

Owns the built-in provider definition catalog and federated Torznab/Newznab search. It normalizes RSS/XML results and never exposes indexer API keys to clients.

- Depends on: `core`
- Environment: `NOVI_INDEXERS_JSON`
- Commands: `SearchIndexers`
- Publishes: `IndexerSearchCompleted.v1`
- API: `GET /api/v1/indexers/definitions`, `/health`, and `/search?query=`
- Failure behavior: one provider failure is reported without discarding results from healthy providers
- Local checks: `npm test`

Built-in definitions are configuration templates, not active third-party services. Administrators must supply authorized endpoints, credentials, category allowlists, and any required terms acknowledgement.

Novi does not vendor Prowlarr's upstream Cardigann YAML collection. The catalog
supports unlimited administrator-provided metadata definitions, while only
native Torznab/Newznab and compatible proxy entries can execute searches today.

The web manager includes 1337x, AnimeTosho, Isohunt2, LimeTorrents,
ThePirateBay, TorrentDownloads, and Torrentio as enabled catalog selections by
default. These selections persist locally in the browser and remain
catalog-only until an administrator supplies a lawful, authorized
Cardigann-compatible bridge.
