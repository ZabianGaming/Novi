# Saved versions overhaul: design

Status: approved by the owner on 2027-01-02. Build plan: [saved-versions-overhaul-plan.md](saved-versions-overhaul-plan.md).
Layout reference: [clickable mockup](saved-versions-overhaul-mockup.html) (sample data, approved 2027-01-02).

## Why

- There is no way to open a show and see which link each season and episode uses,
  so replacing a bad one means searching the database.
- The Curator saves links that Novi then passes over, which wastes its work and
  slows playback. On 2027-01-02 that was 293 of 1,335 production links. Starts
  that needed a live search averaged 7.0 s, against 1.9 s without one.
- The release picker cannot search for a season. It always searches "<show> Complete".

## Goals

1. See and change every saved link for a title in one popup: a pack, a season, an
   episode or a movie version.
2. One set of link rules, used by Novi and the Curator.
3. The same screens and features in both tools, except bulk gathering.
4. Anything that needs attention appears in one list that can be emptied.

Not goals: custom rules per show, side-by-side release comparison, changes to the
viewer's own version picker in the player, or changes to the bulk scan screen.

It fails if hosted Novi needs the owner's computer, if the two tools disagree
about a link, or if an automatic search replaces a link the owner chose.

## Constraints

- Workers Free: 50 subrequests and about 10 ms CPU per request.
- Preview and production share one database, so migrations are additive and must
  be safe for the code production runs now.
- Scheduled work is a `MaintenanceTask`.

## Approaches considered

| Approach | Trade-off |
|---|---|
| **One popup per title, shared by both tools (chosen)** | Most work, but it answers "what does this show use?" and keeps the tools identical |
| Filters on the Automatic picks list | Quick, but still one release at a time and no season view |
| Show view in the Curator only | No hosting limits, but needs the owner's computer |

## Link rules

All in `modules/`, used by playback, background searches, the picker and the Curator.

### Size

| Preset | Target | Good range | Hard limit |
|---|---|---|---|
| Compact | 0.6 GB/hr | 0.5x to 2x target | 3 GB/hr |
| Standard | 1 GB/hr | 0.5x to 2x target | 3 GB/hr |
| Cinema | 4 GB/hr | 0.5x to 2x target | 8 GB/hr |

- Limits apply to movies and episodes, and to automatic and manual saving. They
  replace the three-times allowance for whole-show packs.
- Episodes shorter than 22 minutes are sized as 22 minutes, with a maximum of twice
  the target (about 730 MB on Standard).
- A custom target above the hard limit is treated as the limit.
- Watch Now may still play a larger copy when the only alternative is an error.
  It never saves one.

### Order of preference

Each file is judged on its own, never by a pack's total size.

1. **Good:** 1080p or better (4K for Cinema) and within the good range.
2. **Larger:** same resolution, above the good range, within the hard limit. Not a problem.
3. **Fallback:** below the preset's resolution, resolution not stated, or under
   half the target. Saved only when nothing better exists, and listed in Needs review.

A pack beats single episodes while its files are Good or Larger. A Fallback file
never replaces a Good or Larger one. Language, HDR, device support, blocked copies and theater, 3D and
commentary checks still apply at every level.

### Saved means playable

Novi plays any saved link at once, at all three levels, if those other checks pass.
It no longer searches live first because of size or resolution. Curator and nightly
rechecks keep looking for a better one on the current schedule.

### Title matching

TheTVDB names such as "The Flash (2014)" currently reject every pack. The year is
treated as separate from the name. Because another show can share the name, a pack
for such a title must state the matching year in its release or file names.

### Files holding several episodes

- Their size is judged against the combined runtime.
- Automatic picks do not use them, because choosing the second episode would start
  at the first. They can be chosen by hand, with that explained on the review screen.

### Editions

Movies only. Shows are saved without one, and a show's existing manual links play
whatever edition they were saved under. Today a link saved as Standard or Unrated
is ignored unless it is also the default.

## Screens

Follow the mockup. Shared components in `app/settings`, used by both tools.

### Saved versions page

- Search, media type, **Needs review** and **All titles**. Each row opens its title.
- A search also offers catalog titles with nothing saved.
- **Check all links** and **Find better links for selected** work through titles one
  at a time from the open page, with progress and Stop. Leaving the page stops them.
- This replaces the Movies, TV shows, All manually saved, Automatic picks and
  Clean up links tabs.

### Title popup

- Show: Overview, one entry per season with a status dot, and Blocked when needed.
  Overview groups neighbouring seasons that share a pack.
- Movie: saved versions and Add version, with one default.
- Opening a season checks its links again.
- Actions: Find a better link, Choose manually, Check audio, Report a problem,
  Remove, Keep anyway, Let Novi manage it.
- An action on a season affects only that season, even when its pack covers more.
  Links chosen by hand are kept unless one is changed directly, reported, or
  included in a manual pack choice, which warns first.
- Remove leaves no link. Novi searches at the next play and may save one.
- Older episodes with several manual links show the one that plays, with the rest
  under Other saved versions.

### Release picker

- Searches for what was clicked: the season ("Lioness S03"), the episode, or the
  whole show. Packs covering that season are included.
- Filters: type, resolution, cached, edition (movies). Sort: best match, smallest, largest.
- Releases over the limit are hidden, can be shown, and cannot be saved.
- Paste magnet and My TorBox stay.

### Review and save

- Opening it adds the release to TorBox, as today, then matches files and checks audio.
- A wider pack can be used for the clicked season or for everything it holds.
- Files can be unticked. An episode without a file keeps its current link.
- AirLock protection stays. Editions are detected and can be corrected.

## Problems shown

| Problem | Can be kept |
|---|---|
| No link (aired more than 2 days ago, in a season at least half linked) | No |
| No longer cached | No |
| No matching file | No |
| No English audio (checked) | No |
| May not start in English (from the name) | Yes |
| Low resolution, resolution not stated, or small file | Yes |
| Over the size limit | Yes, for links saved before this change |
| Theater, 3D or commentary copy | Yes |

A missing link counts only when at least half of the season's aired episodes have one.
Otherwise every show with a few links saved ahead of time would need review. Other
seasons still show how many episodes are linked. Links chosen by hand are judged only
by an audio check.

**Keep anyway** hides that problem for that link only. A different problem, or a
new link, shows again.

**Check audio** reads TorBox's track list. Finding English clears the language
warning; only other languages turns it into No English audio. Packs are sampled with one
episode. Track results are stored per file and reused. A saved link missing from the
TorBox account is added first, and the button says so.

## Data

New tables, server-side access only, like the existing ones:

- **Title status:** one row per saved title, with its name, year, next air date, last
  check, problems by episode, kept problems and audio tracks. Lists and searches read
  only this, because looking up hundreds of names at TheTVDB would exceed the hosted
  limits.
- **Link changes:** before and after for each change, used by Undo. Kept 30 days and
  pruned by a new `MaintenanceTask`.

Changes to existing data:

- The blocklist gains an optional release name, reason and date. Unblocking removes
  only the chosen episodes. Older entries show as "Replaced earlier".
- Replacing or removing a link no longer blocks the old one. Only Report a problem does,
  until it is unblocked. Replaced single episodes are therefore not kept as blocklist rows.
- Reporting a pack from one season blocks it for that season only. A season made of
  separate links has no Report button; the bad episode is reported on its own.
- Links chosen by hand stay in the manual tables and automatic ones in the curated
  tables. The popup combines them, and the manual link wins. Let Novi manage it
  turns the manual link into an automatic one without losing it.

Every change runs in one transaction that checks the links are still what the page
showed. If not, nothing is saved and the page reloads. Undo has the same check.

## How the work runs

- One shared check reviews a title, or one season of a show, and updates both status
  tables. Opening a season, Check all links, the nightly task and the Curator all use it.
- A new nightly `MaintenanceTask` checks the titles checked longest ago, in small batches.
- Long jobs are a series of small requests from the page, one title or season each.
  This fits hosted limits and runs identically in the Curator, whose local service
  answers the same requests from the owner's computer.
- When search providers are busy, the result says so and the current link stays.
- The Curator's `audit` and `retry` commands stay and use the shared code.

## Build order

One branch, previewed after each step:

1. Link rules, playable saved links and title matching. Measure again with `audit`.
2. Migration, shared check, change and undo functions, and nightly tasks.
3. Page, popup, picker and review screens.
4. Curator switched to the same screens and rebuilt. Old tabs, their unused code and
   the **Known gaps** in the Curator guide removed.

## Testing and acceptance

- Unit tests for each rule, including Flash packs with the right, wrong and no year,
  short episodes, files holding two episodes, and each side of every limit.
- One test runs the same links through the Curator's save rules and Novi's playback
  rules and fails if they disagree.
- PGlite tests for the migration, stale changes, undo, unblock and manual protection.
- Subrequest-budget tests for checking and searching one season.
- On preview: open Lioness, change one season of a multi-season pack, replace a pack by
  hand, undo it, report and unblock a copy, and check a file's audio.
- Before and after counts of flagged links, for the whole library and for The Flash,
  SpongeBob and Family Guy. No links change in production until release; the owner
  then chooses when to run Find better links.
