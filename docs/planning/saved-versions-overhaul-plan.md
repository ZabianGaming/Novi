# Saved versions overhaul: build plan

> **For agentic workers:** use superpowers:executing-plans, task by task. Steps use checkboxes.

**Goal:** One popup per title for every saved link, and one set of link rules for Novi and the Curator.

**Architecture:** Rules are pure functions in `modules/`, imported by playback, background
searches and the Curator. Screens live in `app/settings` and are imported by the Curator. Long
jobs are many small requests from the page, so the hosted Worker and the local service behave alike.

**Tech stack:** TypeScript, React, Supabase (Postgres functions), Cloudflare Workers, `node --test`, PGlite.

**Spec:** [saved-versions-overhaul-design.md](saved-versions-overhaul-design.md)

Stage 1 is detailed here. Each later stage lists its tasks and gets its steps added here before
it starts, because it builds on interfaces the stage before settles.

## Global constraints

- Hard limits: Compact and Standard 3 GB/hr, Cinema 8 GB/hr. Good range 0.5x to 2x target.
- Episodes under 22 minutes are sized as 22 minutes, maximum twice the target.
- Workers Free: 50 subrequests and about 10 ms CPU per request.
- Migrations are additive, idempotent and PGlite-tested. Scheduled work is a `MaintenanceTask`.
- An automatic search never replaces a link chosen by hand.
- After each stage: full `npm test`, `npx tsc --noEmit`, `npm run lint`, changelog, push, migrate, preview.

## Review focus

1. A pack for a different show with the same name ("The Flash" 1990) must not match. (Task 2)
2. A file with no reported size is never treated as within the limit. (Task 1)
3. Combined files such as `S01E01-E02` never become an automatic pack pick. (Task 3)
4. Live search still plays something when every copy is over the limit. (Task 4)
5. A saved 720p link plays at once, but the Curator still looks for a better one. (Tasks 4 and 5)

## Stage 1: link rules

### Task 1: Saved file levels

**Files:** modify `modules/profiles/streaming-profile.ts`, `modules/acquisition/pack-coverage.ts`,
`modules/acquisition/pack-consolidation.ts`; test `tests/streaming-profiles.test.mjs`,
`tests/pack-coverage.test.mjs`, `tests/torrent-curation-recheck.test.mjs`.

**Produces:**
- `savedFileLevel(title, size, profile, context?): "good" | "larger" | "fallback" | null` (null: must not be saved)
- `overSizeLimit(title, size, profile, context?): boolean`
- `acceptableSavedFile(title, size, profile, context?): boolean`, true for good and larger
- Removed: `acceptableSeasonPackFile`, `WHOLE_SHOW_MAXIMUM`, and the `wholeShow` and `maximum` parameters

- [x] Tests: 60 min Standard is good at 0.5 and 2 GB, larger at 2.1 and 3 GB, null at 3.1 GB; 720p,
      unstated resolution and 0.4 GB are fallback; unknown size is null; a 10 min episode is good at
      0.73 GB and null at 0.75 GB; Cinema 2160p is larger at 8 GB and null at 8.1 GB; a 5 GB/hr custom
      Standard target still stops at 3 GB; an HDR conflict is null.
- [x] Run them, see them fail, implement, run again.

### Task 2: Titles with a year in the name

**Files:** modify `modules/acquisition/release-identity.ts`, `pack-consolidation.ts`, `service.ts`;
test `tests/release-identity.test.mjs`, `tests/pack-consolidation.test.mjs`.

**Produces:** `ReleaseMatchRequest.context?: string`, text that may state the year, such as the torrent's name.

- [x] Tests for "The Flash (2014)": accepts `The Flash 2014 S02 1080p` and
      `The.Flash.S02E01.mkv` inside a torrent naming 2014; rejects `The Flash S02` with no year and
      `The Flash 1990 S01`; "Blade Runner 2049" is unchanged.
- [x] Run, fail, implement, run.

### Task 3: Files holding several episodes

**Files:** modify `modules/acquisition/episode-scope.ts`, `pack-coverage.ts`; test `tests/pack-coverage.test.mjs`.

**Produces:** `holdsSeveralEpisodes(name: string): boolean`

- [x] Tests: true for `S01E01-E02`, `S01E01E02`, `S01E01-03`, `1x16 & 1x17`; false for `S01E01`,
      `S01E01-1080p`, `S01E01-10bit`, `S01E05 - 100 Ways`; `packCoverage` skips combined files.
- [x] Run, fail, implement, run.

### Task 4: Playback uses what was saved

**Files:** modify `modules/acquisition/service.ts`, `playback-profile.ts`; test
`tests/watch-selection-flow.test.mjs`, `tests/streaming-profiles.test.mjs`, `tests/saved-media-playback` (where manual versions are tested).

- [x] Tests: a good, larger or fallback saved link starts without an indexer search; an over-limit one
      is used only after the search finds nothing; an over-limit result ranks below every other copy
      but is returned when alone; a show's manual link plays whatever edition it was saved under.
- [x] `startCuratedWatch` uses `savedFileLevel`; `searchCachedLink` prefers good, then larger, then
      fallback; `promoteVerifiedLiveRelease` keeps using `acceptableSavedFile`.
- [x] Run, fail, implement, run.

### Task 5: Curator follows the same rules

**Files:** modify `Curator/torrent-curation-scan.mjs`, `-coverage.mjs`, `-cleanup.mjs`, `-bulk.mjs`,
`Curator/desktop/frontend/link-cleanup.tsx`; test `tests/torrent-curation.test.mjs`,
`tests/saved-link-cleanup.test.mjs`; create `tests/saved-link-parity.test.mjs`.

**Produces:** audit problems `fallback` and `over` in place of `fit`.

- [x] Tests: a movie or episode search saves a fallback only when nothing is good or larger, and never
      an over-limit copy; `linkProblem` returns `fallback` and `over`; the parity test runs each level
      through the Curator's choice and Novi's playback check and expects the same answer.
- [x] Run, fail, implement, run. Rebuild the Curator.
- [x] Measure: repeat the three-show pack search and a production `audit`, both read-only.

## Stage 2: data and shared actions (done 2027-01-02)

6. Migration: title status, link status, link changes; blocklist name, reason and date; functions to change,
   undo, report, unblock and hand back a link. Manual protection covers every TV edition.
7. `modules/acquisition/title-links.ts`: read one title's automatic and manual links as one list by episode.
8. `modules/acquisition/link-review.ts`: check a title or season and store the result, within 50 subrequests.
9. Find a better link, for an episode, season, show or movie. Check audio. Routes for Novi and the local service.
10. `MaintenanceTask`s for the nightly check and for pruning changes after 30 days.

What stage 3 builds on, all at `/api/v1/admin/saved-titles` in Novi and the local service:

- `GET ?q&type&review=1&page` lists titles; `GET ?mode=title&mediaType&tvdbId` returns a `TitleView`.
- `POST` actions: `check`, `find` (one search; `wide` for whole-show packs), `report`, `remove`,
  `release`, `keep`, `unblock`, `audio`, `save` and `undo`. Changes return a `changeId` for Undo.
- One request does one search. The page repeats `find` for a season's pack, then for each episode
  still missing or flagged, and calls `check` after a change.
- Season search for the release picker is part of task 13.

## Stage 3: screens (done 2027-01-02)

11. Saved versions page: search, Needs review, All titles, selection and progress.
12. Title popup: Overview, seasons, episodes, movie versions, Blocked and the changes list.
13. Release picker with season search, filters and sorting.
14. Review and save, with audio, scope choice and editions for movies.

The page logic without React is in `app/settings/title-links-workflow.ts`. The old tabs' code
stays until stage 4, because the Curator still uses it.

## Stage 4: Curator and cleanup

15. Curator uses the new page; the old tabs and code only they used are removed; rebuild.
16. Guides updated, Known gaps removed, final audit and preview acceptance.
