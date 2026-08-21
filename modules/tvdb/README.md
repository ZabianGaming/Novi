# TheTVDB metadata module

Provides server-authenticated TheTVDB API v4 movie and series discovery, search, and detailed metadata. Provider credentials and bearer tokens never appear in API responses or browser code.

All metadata requests pass through a bounded in-memory cache and, where the runtime supports it, the Cloudflare edge cache. Identical concurrent requests are coalesced. Fresh lifetimes are 30 minutes for discovery, 15 minutes for search, 12 hours for title and episode data, and seven days for translations. Older cached values remain eligible as a provider-outage fallback.

- Depends on: `core`
- Environment: `TVDB_API_KEY`, optional `TVDB_SUBSCRIBER_PIN`
- Commands: `DiscoverTvdbCatalog`, `SearchTvdbCatalog`, `GetTvdbTitle`
- Publishes: `MetadataSearchCompleted.v1`
- API: `GET /api/v1/metadata/tvdb/health`, `GET /api/v1/metadata/tvdb/discover`, `GET /api/v1/metadata/tvdb/search?query=`, `GET /api/v1/metadata/tvdb/title?mediaType=&tvdbId=`
- Failure behavior: stale metadata is returned when available; otherwise the module reports `degraded` while core and web remain available
- Local checks: `npm test`

Metadata displayed from the provider must retain visible TheTVDB attribution and comply with the project's selected API license.
