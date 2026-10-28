# TheTVDB metadata module

Provides server-authenticated TheTVDB API v4 movie and series discovery, category browsing, typo-tolerant search, and detailed metadata. Provider credentials and bearer tokens never appear in API responses or browser code.

All metadata requests pass through a bounded in-memory cache and, where the runtime supports it, the Cloudflare edge cache. Identical concurrent requests are coalesced. Fresh lifetimes are 30 minutes for discovery, 15 minutes for search, 12 hours for title and episode data, and seven days for translations. Older cached values remain eligible as a provider-outage fallback.

- Depends on: `core`
- Environment: `TVDB_API_KEY`, optional `TVDB_SUBSCRIBER_PIN`
- Commands: `DiscoverTvdbCatalog`, `SearchTvdbCatalog`, `GetTvdbTitle`, `ListTvdbGenres`, `BrowseTvdbGenre`
- Publishes: `MetadataSearchCompleted.v1`
- API: `GET /api/v1/metadata/tvdb/health`, `GET /api/v1/metadata/tvdb/discover`, `GET /api/v1/metadata/tvdb/genres`, `GET /api/v1/metadata/tvdb/browse?genre=&mediaType=&offset=&limit=`, `GET /api/v1/metadata/tvdb/search?query=&type=&sort=&offset=`, `GET /api/v1/metadata/tvdb/title?mediaType=&tvdbId=`
- Failure behavior: stale metadata is returned when available; otherwise the module reports `degraded` while core and web remain available
- Local checks: `npm test`

`discover` returns an unranked `trendingPool` gathered from the all-time, current-year, and
previous-year lists; the caller ranks it with the [discovery](../discovery/README.md) heat score.
`findTitles` asks for several spellings of a query in parallel and ranks the merged results, so
accents, punctuation, acronyms, run-together words, and small typos all still find their title.
Titles are only translated into English once ranking has decided which ones a viewer will see.
Search merges up to four 60-record primary pages and tries one joined-word hyphenated
spelling (minimum eight characters) even when it already has an exact title. Alternate
and fallback spellings never paginate; overflow failures preserve earlier results.
Up to two list details verify official franchise membership, and up to 16 lightweight
base records (concurrency four) supply cached prominence/status. Exact released titles
stay first; collection membership and prominence elevate mainstream partial matches.
Known unreleased/future titles are omitted, while unknown metadata remains eligible.
English display names use translations, without restricting original language. Final
translation lookups are capped at two per query. See the search plan for call budgets.
Catalog search pages contain up to 36 titles and a nullable `nextOffset`. Sort accepts
`relevance` (default), `release-asc`, or `release-desc`; offsets are integers from 0
through 420. One cached pool per query/type supplies all pages and sort orders.
Dates use the known release date, then release year; unknown dates come last in
both directions, with relevance breaking date ties. Sorting precedes slicing.
Paging exposes the existing bounded candidate pool (at most 420 relevant titles),
not unlimited provider retrieval. The UI auto-loads near the bottom, preserves
results on paging errors, and offers manual load/retry actions.
Search and detail posters accept TVDB's `image_url` as well as existing image fields;
provider `/images/missing/` placeholders do not mask a valid alternative. Entries
with no real provider artwork keep the UI fallback; no extra per-card lookups run.
Episode details retain TheTVDB's seasonal and absolute numbers. Anime pages display both when
available so acquisition can match either `S01E03` or release-group forms such as `- 15`.

Metadata displayed from the provider must retain visible TheTVDB attribution and comply with the project's selected API license.
