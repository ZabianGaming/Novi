# Magnet link priority (issue #38)

Research, 2026-12-21. This covers how Novi finds and ranks releases for series,
why single-episode torrents still win over season packs, and what to change.

**Status:** all three steps are built.
- The background pack finder runs after playback starts
  (`modules/acquisition/pack-workflow.ts`, with its decisions in
  `pack-consolidation.ts` and `pack-coverage.ts`).
- The nightly `packs.catch-up` task retries seasons. Overnight cleanup removes
  what a pack replaced.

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

## Agreed design (owner, 2026-12-21)

1. **Watch Now stays single-episode.** A Watch Now request grabs the best
   single-episode link, as now, so playback starts quickly and reliably.
   Watch Now ranking does not change to prefer packs.
2. **A background task finds the long-term link.** After playback starts, a
   background job looks for a better long-term copy, in this order:
   1. a full-series pack (or a multi-season pack covering every season);
   2. a multi-season pack covering this season;
   3. a season pack.
   It saves that pack as the **primary link** for every episode it covers and
   **retires** the single-episode links it replaces.
3. **Overnight maintenance cleans up.** Retired links and their TorBox downloads
   are removed by the scheduled tasks in the 3–6 AM window, never during
   playback.

## Implementation plan

### 1. Background pack finder (a Workflow, started after playback)

- **Where it runs:** a Cloudflare Workflow, like the My Content import
  Workflow (`modules/my-content/import-workflow.ts`). Each step gets its own
  invocation budget, so the pack search never competes with playback or
  next-episode preparation for the 50-subrequest limit. Workflows are
  available on Workers Free.
- **Trigger:** `prepareAfterPlaybackStarts` creates one instance per series
  and season, with an ID derived from the account, series and season so that
  repeated plays don't start duplicates. It first does a cheap database read
  and skips seasons a pack pick already covers.
- **Steps:**
  1. Load TVDB metadata (seasons, aired episodes, `status`).
  2. **Search the tiers in order:** full series (`Title complete`, then the
     plain title; ended shows first, but a running show can still have a
     multi-season pack), then `Title SNN`. Recognise complete-series markers
     and season ranges (`S01-S05`).
  3. **Verify:** batch-check the cache, then list files. Accept a pack only if
     it holds every aired episode in its claimed coverage, each file meets the
     same preset as Watch Now (`acceptableSeasonPackFile`), and it is not
     rejected for this account. Rank packs by **per-file** fit, never by
     total torrent size.
  4. **Adopt:** add it cached-only (`add_only_if_cached`), wait for it to be
     ready, write file references for every covered episode, and publish the
     automatic pick with `scope = 0` for the whole series or `season × 10000`
     for one season.
  5. **Retire:** mark the single-episode torrents Novi added for the covered
     episodes as superseded (`markSupersededTorrents`), and retire the
     automatic picks for those episodes. A full-series pack also retires the
     season packs it covers.
- **When nothing is found:** record the attempt, so the nightly catch-up can
  retry later (for example after a season finishes airing) without searching
  on every play.

### 2. Keep next-episode preparation single-episode

Move pack adoption out of `prepareSeasonPack` in next-episode preparation and
into the Workflow, sharing one adoption function. Next-episode preparation then
behaves like Watch Now: quick and single-episode, within its 26-second budget.

### 3. Overnight cleanup (scheduled maintenance)

- **TorBox downloads:** already handled. The weekly **Remove unused TorBox
  downloads** task removes superseded single-episode torrents at its next run,
  unless they were watched in the last day.
- **Stale links in the database:** extend the automatic-picks retirement
  (`novi_retire_superseded_curated_picks`, task `automatic-picks.retire-superseded`)
  to delete single-episode and season picks that a newer pack pick fully
  covers, and the file references that point at removed torrents. Its
  interval should drop from 30 days to 7, to match the TorBox cleanup.
- **Catch-up:** the same nightly window retries a few recorded seasons that
  found no pack, by starting the Workflow, so shows watched before this change
  are also consolidated over time.

### 4. Measure

Have the cleanup task report how many single-episode and pack downloads remain
(Settings › Maintenance), so the effect is visible.

## Owner decisions (2026-12-21)

- **No total size cap; judge size per episode.** A pack's size is acceptable
  when each episode file is (now `savedFileLevel`; first `acceptableSeasonPackFile`: half to twice the
  per-episode target for that episode's runtime). A 100 GB pack for a
  100-episode season is fine, since it is about 1 GB per episode. Never compare
  a pack's total size against one episode.
- **1080p stays the standard.** A pack's files must meet the same quality
  preset as Watch Now. A pack never replaces a better single, for example a
  720p pack never replaces a 1080p single.
- **Partial packs are welcome while a show airs.** For a show still airing,
  adopt a pack that covers only some of a season's episodes. It becomes the
  primary link for the episodes it holds, and singles stay for the newer
  episodes. Coverage is what the pack verifiably contains, not every aired
  episode.
- **Complete packs win once a show ends.** For a completed show, or a fully
  aired season, prefer packs covering the whole season (or the whole series).
  A complete pack replaces earlier partial packs and singles. The partial pack
  is retired and cleaned up like a single.

### What changes in the plan

- **Ranking between verified packs:** wider coverage first (full series, then
  multiple seasons, then a whole season, then a partial season), then
  per-file fit. A complete pack never loses to a partial one.
- **Replacement rule:** a new pack replaces an existing link only for the
  episodes it covers, and only if its file for each episode meets the preset
  and is not lower resolution than the link it replaces.
- **Retrying:** a season whose current pick is partial, or a show still airing,
  is retried by the nightly catch-up as new episodes air, and again once the
  season or show completes, so a complete pack can take over.

## Suggested order

1. **Done.** Shared pack rules in `modules/acquisition/pack-coverage.ts`:
   - `packScope` reads a title's claimed scope;
   - `packCoverage` verifies numbered files per aired episode, across season folders;
   - `packFileFit` applies the 1080p minimum and the per-episode size check;
   - `coverageTier` and `rankPacks` rank wider coverage first;
   - `notLowerResolution` is the replacement check, and `packSearchQueries`
     gives the tier search order.
2. **Done.** `PackConsolidationWorkflow` (binding `PACK_CONSOLIDATION`):
   - **Trigger:** `prepareAfterPlaybackStarts` requests it for the season being
     watched, at most once per account, show and season per day (the Workflow
     instance ID).
   - **Skips:** it stops early when a pick already covers the season. For an
     ended show it then looks only for a whole-series pack.
   - **Search:** a pack already in the account is used without searching.
     Otherwise it searches in tier order and checks up to 6 cached candidates
     per search.
   - **Adopt:** it adds the best pack cached-only and waits up to five checks
     for it to be ready. It then re-verifies the real files, writes file
     references for every covered episode, and publishes the picks (show-wide
     `scope = 0`, or one per season). The publish RPC already removes covered
     single-episode picks.
   - **Retire:** it marks the covered single-episode torrents superseded for the
     weekly TorBox cleanup.
   - **Next-episode preparation:** it no longer adopts season packs.
   - **Known gap:** indexer results without a magnet link are skipped, because
     there is no page lookup yet. Overlapping season picks cannot happen: a
     season pick may only cover its own season, there is one per show and
     season, and lookup prefers a show-wide pick.
3. **Done.** Migration `202612210001_pack_requests.sql`:
   - **Attempts:** every Workflow run records its start and its outcome
     (outcome, tier, whether the show has ended).
   - **Catch-up:** `packs.catch-up` claims up to 10 due seasons a night and
     restarts the Workflow (rules in
     [scheduled maintenance](../operations/scheduled-maintenance.md)).
   - **Retiring:** adoption now marks every torrent the pack fully covers as
     superseded, smaller packs included, not just singles. A complete pack
     therefore retires the partial pack it replaces, and a whole-series pack
     retires season packs.
   - **Database clean-up was already in place:**
     - the publish RPC removes covered single-episode picks;
     - a whole-series pick removes covered season picks;
     - file references move to the pack;
     - the weekly TorBox cleanup removes superseded torrents at its next run.

## Local Curator parity (2026-12-24)

The desktop Curator (`Curator/torrent-curation-scan.mjs`) now uses the same pack
rules (`packEpisodeCoverage`, `coverageTier`, `rankPacks`, `picksFor`,
`notLowerResolution`). Targeted scans replace cached singles and partial packs
with verified packs, and publishing marks the replaced TorBox downloads
superseded. The Curator records the torrents it adds as `curated`. Its
`--pack-misses` option searches the seasons this Workflow found nothing for and
records the outcome in `novi_pack_requests`. See
[local torrent curation](../operations/local-torrent-curation.md).
