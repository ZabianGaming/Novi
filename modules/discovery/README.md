# Discovery

Pure ranking logic shared by the home page, the browse page, and catalog search. Nothing here
performs I/O, so every rule below is covered by fast unit tests and can be reasoned about on its own.

## Trending (`trending.ts`)

`heatScore` blends three signals into a 0-100 score:

| Signal | Weight | Why |
| --- | --- | --- |
| Provider rating | 50% | A title nobody rates is not trending. |
| How recent it is | 30% | Decays with a six-year half-life, so the chart is not frozen on all-time favourites. |
| Household plays this fortnight | 20% | Saturates at eight plays, so one binge cannot own the chart. |

`rankTrending` builds this week's chart and the previous week's from the same pool, so every entry
reports its `rank`, `previousRank`, `movement` (`new`/`up`/`down`/`steady`), and `delta`. A small
week-stable wobble (±3) reshuffles titles that are effectively tied without ever overturning a
genuinely hotter one.

## Household plays (`household.ts`)

Reads `playback_progress` once for a four-week window and splits it into this fortnight and the one
before. A missing or unreadable table simply yields no signal — the chart still renders.

## Recommendations (`recommend.ts`)

`tasteProfile` turns watch history into weighted genre tastes. A title counts for more when it was
watched recently (60-day half-life) and actually finished, and a title's first listed genre counts
for more than its last. `recommendTitles` scores candidates by the tastes they share, nudged by the
viewer's preferred format and era, excludes anything already watched, and keeps the watched title
that earned each pick its place so the row can explain itself.

## Search (`search-query.ts`, `search-rank.ts`)

Queries are asked of the provider in several spellings at once — as typed, unaccented with
punctuation as word gaps, and squashed. When no result matches the query exactly, a second round
tries the costlier spellings: the acronym form (`swat` → `s.w.a.t.`) and word splits
(`spiderman` → `spider man`). Everything returned is merged, deduplicated, and ranked by squashed
equality, prefix and substring matches, and typo distance. Exact normalized titles are
protected; explicit edition years come next, and bounded provider prominence helps rank
similarly relevant partial matches. Search gives no release-recency bonus. Exact numeric
titles are preserved rather than mistaken for year filters. Missing scores remain neutral.
See [search optimization](../../docs/discovery/search-optimization.md) for retrieval limits and next steps.

- Depends on: `metadata-tvdb` types, `playback` progress rows
- Local checks: `npm test`
