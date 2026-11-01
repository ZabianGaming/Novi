# Home artwork device cache

Home cards cache the selected public artwork URLs and title-included flag in
browser-local storage under `novi-home-artwork-v1`. This contains no credentials,
user history or image bytes, and is separate for preview and production origins.

| Result | Fresh lifetime | Refresh behavior |
| --- | --- | --- |
| Artwork found | Seven days | Serve stale immediately and refresh once when a card next approaches the viewport; discard after 30 days |
| No artwork found | Six hours | Retry after expiry |
| Request failed or invalid response | Five minutes | Preserve existing good artwork within its 30-day limit; back off before retrying |

Duplicate lookups share a request, with at most four requests active. Mounted
cards subscribe to successful refreshes and unsubscribe when removed. There is
no refresh timer and no request for a fresh device entry. Images still load
directly from their provider using the browser's normal HTTP cache.

The cache holds at most 256 entries and 250,000 serialized characters (roughly
500 KB in UTF-16). Least recently used entries are removed first. Reads validate
URLs, flags, keys and timestamps; writes strip unrelated response properties.
Blocked, full or malformed storage falls back to the memory cache.

The storage key versions the schema/selection policy: bump it if old selections
must be invalidated. Clearing site data also removes this cache. The existing
authenticated artwork endpoint, browser HTTP cache and server metadata caches
continue to apply when a lookup is needed. No database migration is involved.
