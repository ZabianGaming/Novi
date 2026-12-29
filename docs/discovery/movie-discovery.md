# Movie collections and related discovery

Implemented on `codex/local-backend`, 2026-10-07. Current product priorities are in [MASTER_GOALS.md](../planning/MASTER_GOALS.md).

## Behavior

Movie detail pages fetch two rows after the playable details render. Series pages retain their episode guide. Requests do not start playback, add torrents, or download files.

- **More in this collection** uses the movie's official TheTVDB list references and list movie entities. Movies are hydrated through the canonical TVDB catalog and sorted by release date, then year, with unknown dates last. The current movie and duplicate entries are removed.
- **Recommended movies** uses TMDB's per-movie recommendations when `TMDB_READ_ACCESS_TOKEN` is configured. TMDB identities are resolved through IMDb to TVDB before creating links; unmapped and adult-marked TMDB results are skipped. The row preserves recommendation order and excludes the current movie and movies already in the collection.
- Without TMDB credentials, a TMDB outage, or usable mapped suggestions, related TheTVDB genres provide a fallback. Specific genres such as Fantasy carry more weight than broad Action/Drama categories. This is genre-based discovery, not personalized recommendations or a guarantee of thematic similarity.
- Collection requests and recommendations run independently. Partial collection failures retain successfully loaded titles and expose retry. A failed provider never prevents the existing title details or player actions from rendering.

Official franchises work automatically, beyond the explicitly verified names. `MOVIE_FRANCHISES` in `modules/discovery/movie-related.ts` labels 18 verified groups: Middle-earth, Fast & Furious, James Bond, Star Wars, Wizarding World, Star Trek, Ice Age, Toy Story, Jurassic Park, Mission: Impossible, John Wick, Pirates of the Caribbean, Back to the Future, Indiana Jones, The Dark Knight, Alien, Shrek and Avengers. Star Trek merges Original Timeline, Next Generation and Kelvin films; Star Wars merges the broad franchise and Skywalker group. LOTR/Hobbit and Harry Potter/Fantastic Beasts share existing official provider lists.

“Release order” is intentionally explicit. It is not Star Wars episode chronology or another in-universe order. Membership follows provider curation and may include shorts, spinoffs or future announced films. The collection excludes TV entities. Arbitrary unofficial user lists such as “My watched movies” are ignored. A movie with no official collection shows recommendations only.

## Optional TMDB setup

Use the **API Read Access Token** from [TMDB account API settings](https://www.themoviedb.org/settings/api), not the shorter v3 API key. Add it through Novi Settings → Metadata → TMDB read access token when encrypted runtime settings are configured. Alternatively place `TMDB_READ_ACCESS_TOKEN=...` in the server's `.env.local` and restart the web process. Do not put it in client code or commit it. Collections do not need a TMDB token. No viewing history or family account details are sent to either metadata provider; TMDB receives the viewed movie's identifier.

TMDB metadata requests have an eight-second timeout, in-flight coalescing and a bounded 200-entry memory cache scoped to credentials, with a 12-hour TTL. TVDB uses its existing credential-scoped metadata cache. Hydration is bounded to four requests in flight per operation. Movie rows use a private 15-minute HTTP cache; collection enumeration has a defensive 120-film limit, not the recommendation row's 18-item limit. This supports large collections such as James Bond without reducing them to a short recommendation sample.

The optional TMDB path includes its disclaimer and links to `/credits`. That page contains the unmodified approved logo and source attribution, following [TMDB's FAQ](https://developer.themoviedb.org/docs/faq) and [official logo page](https://www.themoviedb.org/about/logos-attribution). The vendored `public/tmdb-logo.svg` came from the official site's `/assets/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg` asset; keep its colors and aspect ratio intact.

## Homepage layout

The “Number one on Novi this week” feature is content-sized, with a smaller heading, two-line overview and less padding. It no longer enforces 78vh desktop / 72vh mobile height. At the checked desktop viewport, Continue Watching begins around 374px from the top and its card is visible without scrolling. Long feature names can wrap rather than clip.

## Validation

- Focused tests cover release ordering, duplicate/current-film removal, large collections, official-only membership, combined Star Trek groups, partial failures, fallback specificity and bounded concurrency.
- Mocked TMDB tests cover exact external-ID mapping, adult/unmapped filtering, response caching and no requests without a token. Live TMDB results remain unverified until an account token is supplied.
- Live API checks: LOTR has the two sequels plus three Hobbit films; Fast & Furious has 12 other provider-listed films/shorts; Dr. No has 24 other Bond films; the 2009 Star Trek page has 12 other movies across the merged groups; the first Harry Potter page has 10 other Wizarding World movies. All these checks returned complete collections.
- Browser verification covers desktop homepage feature sizing and movie rows, canonical card links, and responsive movie collections at 390px. Screenshots are local maintainer artifacts under `.novi/`. Actual iOS/Safari and TV device testing remains planned.
- Production build and TypeScript checks pass; focused lint has no errors (the usual image-optimization warning applies to the attribution SVG). The full suite passed all 529 tests. Results are recorded in `.novi/movie-rows-*.log`. Run the full suite with `NOVI_AUTH_DISABLED_FOR_TESTS=1`, as the existing `npm test` script does, to avoid discovery traffic in worker fixtures.

## Sources

- [TheTVDB v4 API](https://thetvdb.github.io/v4-api/) — official lists, movie IDs and remote-ID search.
- [TMDB recommendations](https://developer.themoviedb.org/reference/movie-recommendations), [movie external IDs](https://developer.themoviedb.org/reference/movie-external-ids), [find by external ID](https://developer.themoviedb.org/reference/find-by-id).
