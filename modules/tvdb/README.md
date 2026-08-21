# TheTVDB metadata module

Provides server-authenticated TheTVDB API v4 movie and series discovery, search, and detailed metadata. Provider credentials and bearer tokens never appear in API responses or browser code.

- Depends on: `core`
- Environment: `TVDB_API_KEY`, optional `TVDB_SUBSCRIBER_PIN`
- Commands: `DiscoverTvdbCatalog`, `SearchTvdbCatalog`, `GetTvdbTitle`
- Publishes: `MetadataSearchCompleted.v1`
- API: `GET /api/v1/metadata/tvdb/health`, `GET /api/v1/metadata/tvdb/discover`, `GET /api/v1/metadata/tvdb/search?query=`
- Failure behavior: the module reports `degraded`; core and web remain available
- Local checks: `npm test`

Metadata displayed from the provider must retain visible TheTVDB attribution and comply with the project's selected API license.
