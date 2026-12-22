# Magnet link priority (issue #38)

Research, 2026-12-21. This covers how Novi finds and ranks releases for series,
why single-episode torrents still win over season packs, and what to change.
No code has changed yet.

## Goal (from the issue)

- **Quick start:** a single-episode release is fine to start playback quickly.
- **Background work:** while the episode plays, find a better long-term copy.
  Prefer a **full-series pack** for shows that have ended, then a **season
  pack**. Then replace the single-episode links and mark them for cleanup.
- **Why packs:** fewer TorBox downloads, fewer database rows, and packs tend to
  stay cached longer.

## How it works today

### Episode playback (`startWatch`, `modules/acquisition/service.ts`)

1. A manual saved version, then a saved TorBox file reference.
2. Ready copies already in the TorBox account, including packs Novi added earlier.
3. An **automatic pick** (`lookupCuratedTorrent`). The lookup already orders a
   whole-title pick (`scope = 0`) first, then a season pack (`scope % 10000 = 0`),
   then a single episode (migration `202611070001`).
4. **Live search** with the episode query, `Title S01E05` (plus the absolute
   number for anime). Eligible results are exact-episode releases and any season
   packs the indexers happen to return (`matchesEpisodeRelease`).
5. Ranking with `rankBrowserCandidates`, which scores streaming fit (resolution
   plus size against the per-episode target), with a small weight on legacy
   quality and seeders. **Nothing in the ranking considers scope.**
6. Cache check on the top 100 candidates, and a file check on the top 10. The
   choice is then made by delivery priority, then rank.
7. A broader fallback (`Title S01`, then `Title`) runs only when no cached
   episode was found.

### After playback starts (`modules/playback/next-episode-preparation.ts`)

`prepareAfterPlaybackStarts` gets a 26-second background budget to prepare the
**next aired episode**. When that episode is in the same season or opens the
next one, `prepareSeasonPack`:

- reuses a pack already in the account, or searches `Title SNN`;
- checks up to 6 cached packs that contain **every aired episode** of that
  season, each episode file within the size range (`acceptableSeasonPackFile`);
- adds the best one (cached only), saves file references for every episode, and
  publishes a season-scope automatic pick;
- marks the single-episode torrents Novi added for that season as superseded
  (`markSupersededTorrents`), so the weekly **Remove unused TorBox downloads**
  task removes them at its next run.

So season consolidation exists, but only as a side effect of preparing the next
episode.

## Why single episodes still win

1. **Ranking has no preference for packs.** For an episode request, a single
   episode near the size target always outranks an equally good pack, and the
   episode query rarely returns packs from most indexers anyway.
2. **Packs are often mis-sized.** `streamingFit` treats a title as a pack only
   if it matches `S01` or `Season 1`:
   - "Complete Series" is not recognised, so its total size is compared with a
     45-minute episode and it scores near zero.
   - A multi-season range such as `S01-S05` is divided by **one** season's
     episode count, so it looks about five times too large.
   - Without a season episode count (some callers omit it), every pack gets a
     flat low size score (0.25).
3. **Consolidation only runs with next-episode preparation.** It is skipped when:
   - the episode is the last aired episode of the show, so there is no successor;
   - the claim is denied, the device or profile is unavailable, or the
     26-second budget runs out;
   - the season is still airing and no pack exists yet. Nothing retries later.
4. **Packs that miss one aired episode are rejected.** The strict rule rejects a
   pack missing any aired episode (a missing special, or an episode numbered
   differently), and Novi does not try again.
5. **There is no full-series step.** `prepareSeasonPack` searches only
   `Title SNN`, checks only that season and publishes only a season-scope pick.
   A complete-series pack is accepted only if the season search happens to
   return it, and even then it is recorded as one season. Hosted Novi never
   publishes a `scope = 0` pick for a series; only the desktop Curator can.

## Recommendations

Ordered by value against effort. All fit within Workers Free (50 subrequests,
about 10 ms CPU per request) and keep the existing cached-only rule for
background adds.

### 1. Fix how packs are sized (small, low risk)

- Recognise complete-series markers (`completeSeriesTitle`) and season ranges
  in `streamingFit`, and divide by the episode count of **every** season
  covered, not one.
- Where no count is known, score the candidate neutrally instead of
  penalising it.
- After the file check, rank packs by the size of the requested episode's
  **own file**, as `prepareSeasonPack` already does, rather than by the
  torrent's total size.

### 2. Prefer a verified pack when quality is equal (small)

Only among candidates that are cached and whose requested file is verified: if
a pack's episode file passes `acceptableSeasonPackFile` and scores within a
small margin of the best single, choose the pack. This costs no extra searches,
so startup speed stays the same.

### 3. A scheduled consolidation task (main piece, issue goal)

Add a `MaintenanceTask` in `modules/maintenance`, as AGENTS.md requires for
repeatable housekeeping. Working name: **Consolidate episode downloads into
packs**.

- **Input:** single-episode torrents Novi recorded adding (`purpose = playback`)
  and their file references, grouped by series and season.
- **Per group, highest tier first:**
  1. **Full series**, when TVDB `status` is `Ended`: search `Title complete`
     and then the plain title. Accept a cached pack whose files cover every
     aired episode of every season, each within size range. Publish a
     `scope = 0` pick with full coverage, and mark covered season packs and
     singles superseded.
  2. **Season**: reuse the existing `prepareSeasonPack` logic as a function the
     task can call without a playback session.
- **Limits:** a few groups per batch, so each invocation stays under the
  subrequest cap. Rely on the framework's cursor and lease. Skip groups already
  covered by a pack pick, which is a cheap database read, and back off on
  indexer cooldowns.
- **Removal:** keep the current path. Superseded torrents are removed at the
  cleanup's next run, unless watched in the last day.
- Also have the database retire **automatic single-episode picks** a new pack
  pick covers, so Saved versions › Automatic picks stays tidy. This could
  extend `novi_retire_superseded_curated_picks`.

### 4. Retry season consolidation when the next episode is missing

When next-episode preparation has no successor or runs out of time, leave the
season to the scheduled task instead of dropping it. The task already finds
these through the added-torrent records, so no extra state is needed.

### 5. Measure before and after

Before changing ranking, count single-episode against pack downloads per
series from the added-torrent records. Show the count in the task's result
(Settings › Maintenance), so the effect is visible.

## Open questions for the owner

- **Size of full-series packs:** is a very large complete-series pack acceptable
  in TorBox (account limits), or should there be a size cap?
- **Quality trade-off:** should a pack win when its files are acceptable but a
  little worse than the singles already held (for example 720p against 1080p)?
  Suggested answer: no; packs must meet the same preset, and only size may be
  looser.
- **Shows still airing:** consolidate only completed seasons, or also adopt a
  partial-season pack and keep singles for newer episodes?
- **Schedule:** weekly, alongside cleanup, or more often for newly watched
  shows?

## Suggested order

1. Sizing fixes and the equal-quality preference (1 and 2), with matching
   contract tests (`tests/matching-*.test.mjs`).
2. Extract the season-pack adoption from `prepareSeasonPack` into a shared
   function.
3. The maintenance task: season tier, then full-series tier, plus retiring
   automatic picks.
