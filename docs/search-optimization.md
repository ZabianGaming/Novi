# Catalog search optimization

Branch: `codex/search-relevance`. Phase 1 deployed to the existing cloud preview
by owner request; future changes can promote through main after testing environments
are reassessed. GitHub main remains at the migration merge baseline.

## Goals

- Broad franchise queries surface recognizable series and movies before incidental content.
- Exact niche titles, accents, punctuation, typos, explicit editions and type filters still work.
- No franchise-specific allowlists, popularity-only ordering, or artwork-based exclusions.
- Keep Worker CPU, provider requests and latency bounded. No AI service required.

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
- Current retrieval: 60 candidates per variant plus at most 60 primary overflow records,
  up to 3 initial variants and 8 fallback variants when no exact title is found;
  filter type locally, return 36 through the API. Cold primary overflow costs one
  additional provider request, served from existing metadata caches on repeat searches.
- Confirm what TVDB search score represents and how often it is missing/zero. It is
  treated as provider prominence, not proof of quality, official status or viewership.
- If core titles are absent, test bounded movie/series-specific retrieval or one extra
  provider page, using documented provider capabilities. Measure recall versus added calls.
- Inspect alias/original/translated names before expanding the candidate contract;
  preserve matched aliases so English display names do not lose search relevance.
- Rank a bounded reserve before translation so unresolved translations do not leave
  avoidable gaps. Deduplicate before expensive comparisons/enrichment where useful.

## Phase 3 — Content intent, only with reliable metadata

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
