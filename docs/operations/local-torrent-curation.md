# Local torrent curation

## Purpose

The Curator is a companion to hosted Novi, not a separate product. It exists for
two reasons:

1. **Bulk gathering.** It finds links for many movies and shows at once and
   stores them in Supabase, so playback starts quickly without a live search.
2. **Avoiding rate limits.** Search providers limit requests from Cloudflare, so
   hosted searches can fail. The Curator searches from this computer instead.

Hosted Novi must still work fully when this computer is off.

## Keeping Novi and the Curator in step

Both tools manage the same saved links, so they must offer the same features and
follow the same rules. Bulk gathering is the only planned exception.

- **Same screens.** The Curator's **Saved versions** tab imports its components
  from `app/settings`. Build shared features there, not as a Curator-only
  copy. Rebuild the app with `npm run build:curation-desktop` after changing them.
- **Same rules.** Size, resolution, language, edition and title matching belong
  in `modules/`, and both tools import them. A rule changed for one tool must
  be changed and tested for the other in the same branch.
- **Saved means playable.** Novi must use any link the Curator is allowed to
  save, subject to device, HDR, language and rejected-copy checks. If Novi
  would pass over a kind of link, the Curator must not save it.
- **One rule for quality and size** (`savedFileLevel`), judged per file:

  | Level | Meaning |
  |---|---|
  | Good | 1080p or better (4K for Cinema), from half to twice the size target |
  | Larger | The same quality above that range, up to the hard limit |
  | Fallback | Lower or unstated resolution, or under half the target. Saved only when nothing better exists; rechecks keep looking |
  | Never saved | Above 3 GB per hour (8 GB for Cinema), or of unknown size |

  Episodes under 22 minutes are sized as 22 minutes, with a limit of twice the
  target. `tests/saved-link-parity.test.mjs` fails if the two tools disagree.

Known gaps as of 2027-01-02, to be closed by the Saved versions overhaul:

- **Clean up links** exists only in the Curator.

## Windows app

Open **Novi Curation.exe** from the top-level `Curator` folder. It includes its
scanner and Node runtime. The React interface uses the Microsoft Edge
WebView2 Runtime and opens in dark mode by default. Use the theme button to
switch themes. The app remembers your choice.

Choose your Novi `.env.local` file if the app does not find it automatically.
The desktop app uses TVDB, TorBox and Supabase credentials to scan against saved
coverage and publish results. Targets use the existing preview deployment profile
beside the configuration directory, or
`NOVI_CURATION_DEV_SERVER_ID` and `NOVI_PRODUCTION_SERVER_ID` in the environment file.

Choose the **Novi target** above the tabs. It applies to scans, publishing and
Saved versions.

### Saved versions

The **Saved versions** tab matches Novi's System Settings section: Movies, TV
shows, All manually saved and Automatic picks. Use it when hosted searches are
rate limited. Find a title, open its version manager, then search releases,
paste a magnet or choose a TorBox download, and save the files. Versions save
to the selected target and TorBox account, exactly as they would in Novi.

The app runs a local service for this tab while it is open and stops it when
you close the window. Its indexer searches leave from this computer. They use
the native indexers and any Torznab connectors in the local
`NOVI_INDEXERS_JSON`, plus an in-memory search cache, rather than the hosted
indexer settings and their shared cooldowns. The tab needs `TVDB_API_KEY`,
`TORBOX_API_KEY` and the Supabase settings in the configuration file. Its
requests and errors also appear in the Activity log. From a terminal,
`npm run curate:torrents -- serve --target dev` starts the same service.

### Clean up links

**Saved versions → Clean up links** checks automatic links and finds new ones.
The work runs in the local service, so you can switch tabs while it runs.

- **Check saved links** reads every automatic link and changes nothing. It flags:

  | Problem | Meaning |
  |---|---|
  | Theater recording, 3D or RiffTrax | The release or file name says so (`modules/acquisition/unwanted-release.ts`) |
  | Not an English release | Tagged with another language, or named in Cyrillic or for a Russian dubbing studio. Playback skips it with English only set |
  | No longer cached | TorBox would have to download it first |
  | No matching file | No file name identifies the title, so playback skips the link |
  | May start in Spanish | Dual Latin American audio |
  | Lower quality than the preset | A fallback. Playback uses it until a better copy appears |
  | Over the size limit | Saved before the limit existed. Playback searches live first |

- **Retry flagged** searches the selected links again from this computer.
- **Retry specific titles** takes a name, a TheTVDB ID or a TheTVDB link. A name
  must match one title exactly; add a year, as in `Smile (2022)`, when several
  share it. A title without a link gets its first one.

A replacement must be cached in TorBox and have no problem, or a milder one than
the current link. Otherwise the current link stays. Replacements are saved
straight away through `novi_change_title_links`, which changes only that title
in a shared pack. The old release is not blocked and may be chosen again later. Titles
with a version saved by hand, in any edition, are skipped, and the database
function refuses them too. For shows, this applies per episode.

```powershell
npm run curate:torrents -- audit --target production
npm run curate:torrents -- retry --target production --flagged --dry-run
npm run curate:torrents -- retry --target production --flagged
npm run curate:torrents -- retry --target production --title "Smile (2022)" --title movie:367283
npm run curate:torrents -- retry --target production --type series --title 81189
```

### Bulk runs

`bulk` does a whole run from the terminal and prints one short summary:

```powershell
npm run curate:torrents -- bulk --target production --movies 100 --shows 50 --hold
npm run curate:torrents -- bulk --target production --movies 100 --shows 50 --db ".novi/bulk/production-202612281900.sqlite"
```

1. Scans the chosen counts. Titles with a link are skipped unless
   `--saved-titles` says otherwise.
2. Checks every proposed link with the **Clean up links** rules. Theater, 3D and
   RiffTrax copies, uncached releases and releases with no matching file are held
   back. Different cuts and unusual names are listed as **Worth a look**.
3. Publishes, unless `--hold` is set. Repeat the command with the same counts and
   the printed `--db` path to continue from there, or to resume a stopped scan.
4. Checks all saved links, then retries flagged ones and movies with no link.

The scan database, log and a list of every proposed link are kept in
`.novi/bulk`. Titles with a version saved by hand are never changed.

### Scan and publish

Under **Scan and publish**, set movie and TV show counts, and
choose a size preset. Zero skips that type. **Include playlist titles** adds
playlist entries to the popularity queue. **Publish automatically after scan**
is optional. You can also use **Publish last scan** after reviewing the run.
Production publishing asks for confirmation. **Stop** retains completed work.
**Resume / retry last** reopens the last scan for the selected environment and
also retries failed or partial titles.
The Activity header shows the title being checked or searched and its place in
the scan, such as `5/50`. The total is the movie and TV counts combined. Titles
skipped because they are already covered do not advance it. The scan log
records local timestamps and elapsed time for each search. It reports picks
found separately from provider errors and states why each title was skipped.
Scan searches also leave from this computer with an in-memory search cache, so
cooldowns that hosted Novi records for Cloudflare's shared addresses do not
pause a local scan.

The selected environment and TorBox account determine which saved coverage the
scanner checks. It skips compatible manual mappings and verifies cached automatic
picks in batches. Movie and TV counts apply to titles that need a search. The
scanner continues through the popularity list when it skips covered titles.
**Prepare TV starters only (S1E1)** prioritizes current-year premieres and checks
that the first aired episode is cached. A verified pack can also cover later episodes.

**Titles already saved** decides what a scan does with titles that have a link:

| Option | CLI | Behaviour |
|---|---|---|
| Skip (new only) | `--saved-titles skip` | Moves on when any cached link exists. Shows only search for missing episodes. |
| Recheck after 60 days | `--saved-titles recheck` | The default. Skips titles checked within 60 days (`--recheck-days`), then looks for something better. |
| Recheck everything | `--saved-titles all` | Ignores the dates. |

- **Every option** checks that links are still cached in TorBox and replaces
  dead ones. Manual links are never searched again. Skipped titles do not use
  up the movie and TV counts.
- **Dates** live in `novi_curation_checks` (migration
  `202612240001_curation_checks.sql`). A pick without a check uses its own date.
  New links are dated when they are published, so an unpublished scan never
  hides a title.
- **Hosted Novi** records a date when it plays a saved link, confirms it in a
  live search, or finishes a background pack search. That dates one movie,
  episode or season, never a whole show.
- **Nothing found:** retried after 30 days, after 2 days for episodes that aired
  in the last 14 days, and after 2 days when at least half the indexer requests
  failed. **Resume / retry last** ignores these waits.
- **Movies:** a recheck replaces a good link only with a higher-scoring release
  for that movie alone.
- **TV packs:** better packs are searched when the show's check is due, or once
  when a season finishes airing. An ended show with complete season packs is
  only moved to a whole-series pack.

**Retry hosted pack misses first** starts the queue with the shows where
hosted Novi's background pack search (issue #38) found nothing, or never
finished, for the selected size preset. These searches run from this computer,
so hosted search cooldowns do not apply, and they can use local Torznab
connectors. Publishing records each season's outcome in Novi's pack requests,
so the nightly **Find long-term packs** task waits its usual interval before
trying those seasons again. From a terminal, add `--pack-misses` to a targeted
scan in a new database.

**Review last scan** compares a verified multi-season pack with an overlapping
manual default. Publishing applies the candidate only to uncovered episodes.
Choose **Keep current default** to close the review and keep that split, or
**Promote verified pack** to recheck its files and set it as the manual default.
Promotion keeps the previous pack as a saved alternate and may add the cached pack
to the TorBox account. Use Novi’s Saved versions to remove the previous version.

**Add cached picks to TorBox** imports saved picks that TorBox already has
cached. **Queue uncached picks (50/hour)** is a separate option. Both apply when
publishing. Cached imports use TorBox's cached-only mode and have their own
pacing. Uncached attempts share the rolling budget used by the CLI when the
app is configured from the same Novi checkout. Publishing saves torrent and
file IDs once the account download and matching file can be verified. If a
download is still processing, use **Publish last scan** again when it is ready.

Scan databases and the selected configuration file path are kept in
`%LOCALAPPDATA%\Novi Curation`. The executable contains no credentials. To
rebuild it, use Windows x64 with Node 22 and Rust, install the npm dependencies
and fetch the locked Cargo dependencies once, then run
`npm run build:curation-desktop` from the repository root. The build places the
executable in `Curator`, next to the scanner and desktop source.

The scanner runs locally and records proposed picks. Use Node 22
or newer and install Novi's dependencies. Set `TVDB_API_KEY` in the local
environment or `.env.local`. Set `SUPABASE_URL` and `SUPABASE_SECRET_KEY` for
the project that holds the user playlists. The scanner reads only media IDs
and types from that project's playlist items. Use `--skip-user-playlists` for
a run with only the built-in public playlists and TVDB popularity.

`TORBOX_API_KEY` enables read-only cache and file-list checks. This is needed
to verify packs. The scanner also uses the built-in video indexers and any
enabled Torznab connectors in local `NOVI_INDEXERS_JSON`.

```powershell
npm run curate:torrents -- scan --preset standard --max-titles 10
npm run curate:torrents -- report
npm run curate:torrents -- scan
npm run curate:torrents -- scan --retry --max-titles 10
npm run curate:torrents -- scan --target dev --movies 0 --shows 50 --starter-only --db .novi/curation-starters.sqlite
npm run curate:torrents -- review --target dev --db .novi/curation-starters.sqlite
```

The first scan snapshots the queue and cutoff date. The queue includes
playlist titles followed by up to 500 popular movies and 500 popular shows
by default. `--per-type` adjusts the popularity quota for a new queue.
Use `--top-movies 50` with a new database for the 50 most popular movies
without playlist or TV targets. Verified movie packs may also cover other
movies in the same collection when published.
Movie pack selection checks the actual cached files against each movie's
runtime and chosen preset. If the requested movie is over the size limit
or its size is unavailable, the scanner searches for a standalone release.
`--max-titles` limits the number processed per invocation. Run the same
command again to continue from the last completed title. `--retry` also
retries targets with missing selections or where at least half the indexer
requests failed. Use a different
`--db` path for a fresh snapshot or a different preset.

Standard maps to Novi's Balanced preset. Compact and Cinema are also available.
TV packs follow the same rules as hosted Novi's background pack finder
(`modules/acquisition/pack-coverage.ts`):

- **Files:** a pack covers only the aired episodes it holds as separate,
  numbered video files. Each file must be at least 1080p, and its size is
  judged against that episode's runtime, never as the pack's total. It must be
  Good or Larger in the table above. Files holding several episodes are not used,
  because playing the second would start at the first.
- **Ranking:** wider coverage wins: the whole series, then several seasons,
  then a whole season, then part of a season. Packs with equal coverage are
  ranked by per-file fit.
- **Picks:** a pack covering every season is published as one show-wide pick.
  Other packs get one pick for each season they hold at least two episodes of.
- **Upgrades:** with `--target`, manual links and complete packs are left alone.
  Cached single-episode picks and partial packs can be replaced by a pack that
  fully covers them, unless the pack is lower resolution. Publishing removes the
  replaced picks and marks their TorBox downloads for the next **Remove unused
  TorBox downloads** run, once the pack is ready in the account.
- **Saved links:** hosted playback and the scan judge a saved file by one rule
  (`savedFileLevel`), described above.
- **Episodes:** single episodes are searched only when no link covers them.
- **Names with a year:** a pack for a title such as *The Flash (2014)* must state
  that year in its release or file names, because another show shares the name.

The scanner searches the plain title for multi-season packs (ended shows try
`Title complete` first), then each season that still needs one. Movie packs list the collection members verified in the file list.
Uncached standalone candidates need at least three reported seeders. The
current scan accepts indexer results with a v1 magnet and verifies packs with
TorBox's cached file metadata.

The default SQLite database is `.novi/torrent-curation.sqlite`. Treat the
database and JSON report as private because they contain magnets and playlist
title IDs.

## Publish and upgrade

Coverage-aware publication and pack promotion require migration
`202611270001_coverage_aware_curation.sql`. Specify `--target` when scanning to
check existing picks. A scan without a target uses the local queue only.

Apply `supabase/migrations/202611070001_torrent_curation.sql` manually after
review. Preview and production share a Supabase project. Publish with
`--target dev` for preview or `--target production` for the main site.
The tool uses the server IDs in the checkout's local preview deployment
profile. If that file is unavailable, set `NOVI_CURATION_DEV_SERVER_ID` and
`NOVI_PRODUCTION_SERVER_ID` to the two distinct server IDs. Publishing uses
the same Supabase URL and secret as playlist reading.

```powershell
npm run curate:torrents -- report
npm run curate:torrents -- publish --target dev
npm run curate:torrents -- scan --upgrade --max-titles 10
npm run curate:torrents -- scan
npm run curate:torrents -- publish --target dev
```

Review the report before publishing. The publisher processes successful and
partial scan results in retryable batches. A shared pack uses one magnet per
server. A verified season or show pack retires only the narrower selections it
fully covers. Existing picks use their original preset unless you explicitly
pass `publish --target dev --replace-preset`. A scan with missing results leaves published
picks available. Earlier snapshots contain TVDB episode IDs without season and
episode coordinates. Run `scan --upgrade` to make those TV picks publishable.
Use `--upgrade` once to start a new TV pass, then resume with `scan`.

Supabase-backed playback consults the saved pick for the requested title or
episode and current preset. Novi checks TorBox cache, file identity, and
playback fit before submission. The regular search still handles cache misses,
unsuitable files, and lookup failures. Under the default Standard settings,
a higher-scoring cached live result with one verified video can update an
existing movie or episode pick. Pack upgrades come from local scans.

## Reuse existing TorBox files

Review and manually apply
`supabase/migrations/202611070002_torbox_file_references.sql` to enable saved
TorBox file references. They are scoped to the Novi server and the TorBox
credential used to verify them.

Run `publish` with `TORBOX_API_KEY` and `TVDB_API_KEY` configured to backfill
references for ready account downloads that match published picks. You can
repeat it after cache warming completes. Movie collections and TV packs share
one torrent ID and get a separate verified file ID for each matching movie or
episode. Only files with an unambiguous match are backfilled.

Novi also records the reference when it finds a playable account copy. On
later requests it checks that torrent directly and rematches the file if
necessary. If the reference is missing or no longer usable, Novi uses its
existing account and magnet search flow.

## Warm the TorBox cache

Use the same TorBox account as Novi. The local command checks current cache
availability, account downloads, and queued torrents, and deduplicates packs by
info hash. It reads picks from the selected scan database.

```powershell
npm run curate:torrents -- cache --db .novi/curation-pilot.sqlite --limit 2
npm run curate:torrents -- cache --db .novi/curation-pilot.sqlite --limit 2 --submit
```

The first command previews the batch. The second submits eligible picks to
TorBox. The default limit is five and the maximum is 25 per run. Check TorBox
for download progress. Acceptance means TorBox received the request, and
readiness depends on the download completing.

Add `--target dev` or `--target production` to record submitted torrents as
curated, so **Remove unused TorBox downloads** can manage them. Publishing with
the TorBox options and promoting a reviewed pack record them automatically.

The tool counts up to 50 submission attempts per rolling hour per TorBox API
key, across runs and scan databases in this checkout. The counter lives in
`.novi/torbox-cache-budget.sqlite` and includes failed attempts. If the tool
reaches its budget, it prints when to retry. Rerun the command to continue.
TorBox also counts uncached requests sent by playback or other tools using the
same key. The command stops if TorBox returns a rate-limit error.

## Manage picks in System Settings

Review and manually apply
\`supabase/migrations/202611070003_curated_link_dashboard.sql\`. In Novi, open
**System Settings → Library → Saved links** as an administrator. Search by
release name or TVDB ID, filter by media type, and sort by size, date, or name.
Expand a release to view the titles and TV coverage it serves.

**Fetch new link** searches configured indexers with the saved size preset or
the replacement preset you select. For a movie group, it first tries to find
one release covering every member, then tries individual movies. For TV, the
replacement must cover the saved scope. Novi saves the replacement only after
it finds a pick for every affected selection. The old hash is excluded from
future picks and playback for that coverage. This action searches one group
at a time and supports up to 25 saved selections per group.

Review and apply `supabase/migrations/202611070004_delete_curated_link.sql`
to enable the trash button beside **Fetch new link**. The confirmation shows
how many selections share the magnet. Deletion removes the saved magnet and
its selections from the current Novi server. Use a fresh local scan to
rebuild those picks.
