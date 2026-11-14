# Catalog search optimization

Branch: `codex/search-relevance`. Phase 1 deployed to the existing cloud preview
by owner request; future changes can promote through main after testing environments
are reassessed. GitHub main remains at the migration merge baseline.

## Goals

- Broad franchise queries surface recognizable series and movies before incidental content.
- Exact niche titles, accents, punctuation, typos, explicit editions and type filters still work.
- No franchise-specific allowlists, popularity-only ordering, or artwork-based exclusions.
- Keep Worker CPU, provider requests and latency bounded. No AI service required.

## Search controls and paging (2026-10-28)

Mobile search now separates the initial popular/recent view, live query completions
with four compact top matches, and an explicit full-results grid. Completions use
only the current account's history and returned catalog names; no new provider
requests or fabricated suggestions are added. Clear all removes the displayed
history snapshot through the existing account-checked RPCs, preserving other-device
additions and stopping on errors/account changes. No schema change is needed.

The catalog overlay now offers relevance, ascending release date and descending
release date. The API sorts the entire retrieved pool before returning 36-title
pages with `nextOffset`; the client appends pages when approaching the bottom and
also offers a Load more button. Query, type and sort changes cancel pending work
and restart paging. Failed pages retain earlier results and require an explicit
retry. Clicking the surrounding backdrop, the close button or Escape dismisses
search; result controls and their portaled menus remain interactive.

The existing retrieval and relevance budgets below remain in force. A cached
query/type pool contains at most 420 eligible candidates, with at most two English
translation lookups for that pool. Paging and sort changes reuse it. End of results
means the end of this retrieved pool, not every match in TheTVDB. Release years
stand in for missing full dates, and unknown dates sort last in either direction.

## Phase 1 — Ranking foundation (implemented)

- Protect exact normalized titles as the first ranking tier.
- Within that tier, prefer an explicitly requested release year, then combine textual
  relevance with bounded logarithmic provider score (maximum contribution 0.18).
- Remove release-recency bonuses and newest-year tie breaking from search.
- Preserve numeric exact titles (e.g. Pokémon 2000) instead of treating every year-like
  number as an edition filter. Keep missing/invalid scores neutral; retain niche results.
- Keep the existing candidate limit, variant budget, caching and translation strategy.
- Regression fixtures: Pokémon, Spider-Man, Batman, The Office, Dune, edition years,
  malformed scores, stable ties, deduplication and typo/phrase fallback behavior.

## Phase 2 — Retrieval and signal audit

- Implemented bounded overflow retrieval after reproducing the missing classic:
  live `pokemon` first 60 contained no series 76703; offset 60 contained the 1997
  series with English translation Pokémon. `pokemon indigo` returned that series.
  Typed series-only and accented first pages also missed it, so neither is a fix alone.
- Expand only the primary spelling by one cached 60-record page when its first page
  is full; merge/deduplicate/rank before the 36-result API cutoff. Overflow outages
  preserve first-page results. No recursive pagination or arbitrary next-link fetch.
- Search responses inspected had no score values: phase 1 prominence weighting cannot
  distinguish those entries. Exact title protection still prioritizes the classic.
- Fixed independent recent-history `Window.fetch` receiver failure for load/save/delete.
- Inspect sanitized provider results for Pokemon/Pokémon, Batman, Spider-Man, Star Wars,
  The Office, Avatar and a few niche exact titles; record presence and top-10 relevance.
- Initial phase-2 retrieval used two primary pages; phase 3 below supersedes that
  budget with four primary pages and bounded metadata enrichment. The API still
  returns 36 results and filters the requested movie/series type before enrichment.
- Confirm what TVDB search score represents and how often it is missing/zero. It is
  treated as provider prominence, not proof of quality, official status or viewership.
- If core titles are absent, test bounded movie/series-specific retrieval or one extra
  provider page, using documented provider capabilities. Measure recall versus added calls.
- Inspect alias/original/translated names before expanding the candidate contract;
  preserve matched aliases so English display names do not lose search relevance.
- Rank a bounded reserve before translation so unresolved translations do not leave
  avoidable gaps. Deduplicate before expensive comparisons/enrichment where useful.

## Phase 3 — Content intent, only with reliable metadata

- Implementation plan (owner authorized development and hosted rollout):
  1. Merge up to four primary pages and three alternate spellings, including one
     hyphenated joined-word variant (minimum eight characters) even when an exact
     match already exists. Translate display names without filtering origin language.
  2. Deduplicate and require stronger relevance before enrichment (floor 0.5).
  3. Check at most two returned list hints; only `isOfficial: true` membership
     supplies a franchise boost. Never infer official status from studio/name.
  4. Enrich up to 16 distinct candidates through lightweight movie/series base
     records, four at a time. Reserve eight slots for non-collection/exact matches
     and eight for collection members; fill unused slots from the remaining pool.
  5. Hide future-dated/confirmed announced or in-production titles. Preserve exact
     released-title intent, then blend relevance, bounded prominence and verified
     collection membership. Missing scores/classifications stay neutral.
  6. Limit English translation lookups to two final results; other items use the
     English name already supplied by search. Keep existing cache/coalescing.
  7. Verify classic series, the 24-film Pokémon collection, modern Spider-Man movies,
     weaker fan matches, unknown metadata, request ceilings and provider outages.
     Run builds/checks, then deploy to the existing Worker on this branch.
- Maximum metadata network calls: seven initial search pages, eight untried fallback
  queries, two list lookups, sixteen base records and two translations, plus token
  logins (up to four initial concurrent spelling requests on a cold token cache).
  Typical exact franchise queries skip fallback. Auth/configuration and cache
  operations are separate; this does not certify Free CPU/subrequest headroom.
- Known limit: collection membership boosts returned candidates; it cannot guarantee
  recovery of every collection item if a franchise exceeds the bounded retrieval pool.
- No new UI mode, database migration, TMDB key, title allowlist, unbounded per-result
  detail scans, English-origin restriction or blanket ban on independent films.
- Validation against actual metadata using the compiled local Worker: `pokemon`
  returned series 76703 first and all 24 official collection movies among 36 hits,
  with Wild Card absent; `spiderman` included Homecoming, Far From Home, No Way Home
  and Across the Spider-Verse. Cold calls: 25 and 23 respectively. Repeating Pokémon
  used zero metadata requests in process memory. Wall times ~1.5s / 0.9s / 12ms are
  local audit observations, not hosted latency guarantees or Worker CPU readings.

- Evaluate provider classifications for scripted TV/movies versus web/playthrough content.
- Apply a soft demotion only when classification is trustworthy; exact intent wins.
- If TVDB prominence is insufficient, evaluate cached TMDB enrichment for a bounded
  shortlist; avoid per-result detail requests on every keystroke. Keep TVDB identity.
- Do not infer unofficial status from a low score, missing image, anime origin or age.

## Acceptance and rollout

- Compare top-10/top-36 results before/after on the query set; record candidate recall,
  exact-hit position, mainstream coverage and false demotions using sanitized snapshots.
- Run unit and search API fixtures, type/lint checks and both deployment build profiles.
- Benchmark ranking at the bounded candidate ceiling and measure cold/warm request CPU,
  latency and outgoing calls before changing retrieval/enrichment budgets.
- Test mobile/type filters and provider outage behavior before merging to main.
- Phase 1 fixture success does not establish live Pokemon recall or provider score quality.
- Phase 1 deployment authorized 2026-10-27; unresolved LG compatibility is separate.
