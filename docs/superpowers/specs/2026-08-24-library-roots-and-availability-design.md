# Configurable Library Roots and On-Page Availability

Date: 2026-08-24
Status: Approved for implementation
Follows: `2026-08-24-server-managed-library-design.md`

## Problem

Three gaps remain after the server-managed library work.

1. The library lives wherever `NOVI_LIBRARY_ROOT` points, set once in the
   environment and read at worker startup. An operator cannot put TV on a large
   spinning disk and movies on an SSD, and cannot change either without editing
   env files.
2. A viewer on a title page cannot tell whether a title is on the server or
   streamed on demand, nor at what quality. Every fact needed is already stored
   in `media_streams` and `media_files`; none of it is exposed.
3. A season-scoped acquisition imports exactly one file. `selectMediaFile`
   picks the single largest file matching the season, so marking "Season 2"
   keeps one episode, not ten. Per-episode availability cannot be honest until
   this is fixed.

## Goals

- An admin sets a base directory per media type, from Settings, validated live.
- Availability and quality appear on the title page for every signed-in viewer.
- A season acquisition stores every episode in the pack as its own asset.
- Changing a base directory never corrupts anything and never moves files.

## Non-Goals

- Migrating or relocating files when a base changes. See "Availability is
  determined by the disk" below: the old location is simply forgotten.
- A full filesystem crawl that adopts unknown files into the library. Novi
  checks the paths it expects; it does not discover media it never imported.
- Audiobook acquisition. Audiobooks keep configuration-only support.
- Quality upgrades, or re-downloading a title because a better release exists.

## Availability is determined by the disk

The operator asked for this explicitly, and it removes a whole class of state
from the system: **no asset records where it was written.**

A stored asset's location is always recomputed as:

```
currentBase(mediaType) or NOVI_LIBRARY_ROOT   +   relativePath
```

If a file is not at that path, it does not exist as far as Novi is concerned.
Nothing is moved, nothing is deleted, and the previous location is never
consulted.

The consequence, stated plainly because it costs bandwidth: changing a base
while retention policies are on causes those titles to download again into the
new location. An operator who moves the files themselves first will have them
found by the existence check and nothing re-downloads.

`media_assets` gains a `missing` state. The tick marks an asset `missing` when
its expected file is absent, which makes `findLocalAsset` stop returning it
(it filters on `state = 'stored'`), which in turn lets retention reconciliation
queue a fresh download. One mechanism covers a moved root, a manually deleted
file, and an unmounted disk.

## Architecture

### Library roots

`library_layout` gains a `base` per media type:

```json
{
  "movie":     { "base": "/mnt/media/films", "folder": "movies",     "template": "…" },
  "series":    { "base": "/mnt/archive",     "folder": "tv",         "template": "…" },
  "audiobook": { "base": "",                 "folder": "audiobooks", "template": "…" }
}
```

An empty `base` means the worker's own `NOVI_LIBRARY_ROOT`, so an installation
that never opens this screen behaves exactly as it does today.

`renderLibraryPath` is unchanged and still returns a relative POSIX path. The
base is applied only by the worker, which owns the filesystem.

**Base validation** is performed by the worker, because only the worker can see
the filesystem. `POST /v1/roots/validate` takes `{ base }` and returns
`{ base, absolute, exists, writable, allowed, detail }`. A base is rejected
unless it is absolute, already exists, is a directory, is writable, and is not
a system path (`/`, `/etc`, `/usr`, `/bin`, `/sbin`, `/var`, `/boot`, `/dev`,
`/proc`, `/sys`, `/System`, `/Library`, `/Applications`, `/Windows`, or a
Windows drive root). Requiring the directory to already exist is deliberate: a
typo then fails loudly instead of silently creating `/mnt/tpyo`.

`PUT /api/v1/library/layout` validates every non-empty base through the worker
before saving, and returns 422 with the offending base and reason on failure.
The Settings UI validates on blur so an admin sees the verdict before saving.

### How the worker learns the roots

The worker has no database access, and adding settings lookups to every asset
request would change several existing signatures. Instead the existing tick
carries them: the response of `POST /api/v1/acquisition/tick` gains

```json
{ "roots": { "movie": "/mnt/media/films", "series": "/mnt/archive", "audiobook": "" } }
```

The worker stores these in memory and resolves `base(mediaType) || root` for
every job. The tick already runs every 15 seconds; it additionally fires once
immediately at worker startup so roots are current before the first request
rather than up to 15 seconds later. Until a first successful tick the worker
falls back to `NOVI_LIBRARY_ROOT`, which is also the correct answer for any
installation that has not configured bases.

Containment is still enforced: the worker refuses to write or read a path that
does not resolve inside the base it selected for that media type.

### One asset per episode

A season acquisition currently produces one asset. It will produce one per
episode, reusing the worker's existing one-job-one-file contract rather than
teaching the worker about multi-file jobs. The web app simply creates several
jobs, so resume-by-byte-range, FFprobe verification, and atomic promotion all
keep working untouched.

```
acquisition (scope "season 2")
   ├─ media_asset uuid-a  scope "season 2, episode 1"  → worker job uuid-a
   ├─ media_asset uuid-b  scope "season 2, episode 2"  → worker job uuid-b
   └─ …
```

The scope label `season N, episode M` is exactly what episode playback already
searches for in `findLocalAsset`, so per-episode local playback starts working
as a direct consequence, with no change to the playback path.

`media_assets` gains three columns: `acquisition_id`, `season_number`, and
`episode_number`. The scope string is retained so existing lookups keep working;
the numeric columns exist so the title page can query per-episode availability
without parsing text.

**Selecting the episode files.** `selectSeasonFiles(download, season)` returns
one entry per episode: streamable files whose name matches the season, grouped
by the episode number parsed from the name, keeping the largest file per
episode number. Files with no parseable episode number are skipped, which
removes samples, extras, and trailers without a separate blocklist. A pack that
yields no episode files falls back to the current single-file behavior so a
mislabeled release still imports something rather than failing.

**Acquisition progress.** The acquisition is `importing` while any child asset
is still importing, `stored` when at least one child stored and none are still
importing, and `failed` only when every child failed. A partially imported
season is a usable season, so one bad file must not fail the other nine.

### Availability and quality on the page

`GET /api/v1/library/status?tvdbId=&mediaType=` is available to any signed-in
user. It returns one entry per known asset for that title:

```json
{
  "entries": [
    { "scope": "season 2, episode 7", "seasonNumber": 2, "episodeNumber": 7,
      "state": "stored",
      "quality": { "resolution": "1080p", "videoCodec": "H.264", "audio": "5.1",
                   "sizeBytes": 4509715660, "container": "matroska", "durationSeconds": 2712 },
      "path": "/mnt/archive/tv/Severance (2022)/Season 02/…" }
  ]
}
```

`path` is included only for administrators. Resolution, codec, audio layout,
and size are shown to everyone; they are useful and not sensitive.

`describeQuality(streams, file, asset)` is a pure function so it can be tested
directly: height maps to the nearest standard label (`2160p`, `1440p`, `1080p`,
`720p`, `576p`, `480p`, else `${height}p`), `codec_name` maps to a friendly name
(`h264` → `H.264`, `hevc` → `HEVC`, `av1` → `AV1`, `vp9` → `VP9`, otherwise the
raw name uppercased), and channel count maps to a layout (`1` → `Mono`, `2` →
`Stereo`, `6` → `5.1`, `8` → `7.1`, else `${channels}ch`). Any missing field is
omitted rather than guessed.

The title page renders:

- Under the movie Play button, or in the series header: a roll-up such as
  `8 of 10 episodes on server` or `On server · 1080p · H.264 · 4.2 GB`.
- On each episode row: `✓ On server · 1080p · H.264 · 5.1 · 4.2 GB`, or
  `Streams on demand` when there is no stored asset.

### Existence checking

`POST /v1/assets/verify` takes `{ ids: string[] }` (at most 200) and returns
`{ results: [{ id, exists, size }] }`. The worker resolves each job's path
against the current base and stats it.

The tick verifies a bounded batch of stored assets each pass (50, oldest
checked first, tracked by a `verified_at` column on `media_assets`) and flips
any absent asset to `missing`. The status route also verifies the assets it is
about to report, so a title page never claims a file exists when it does not.

## Error handling

- Worker unreachable: base validation returns "the media worker is
  unavailable", and the layout cannot be saved with a changed base. Existing
  settings are untouched. The status route reports assets as `unknown` rather
  than asserting either way.
- A base that becomes unreadable later (unmounted disk) marks its assets
  `missing`; they return to `stored` on the next verification once the disk is
  back, because verification is a plain existence check with no memory.
- A season pack import where some episodes fail leaves those episodes absent
  and the rest playable, with the failure reason on the acquisition.
- `describeQuality` never throws on incomplete probe data; it omits fields.

## Testing

- `tests/library-layout.test.mjs` extended: a base is carried through
  validation, an empty base is allowed, `renderLibraryPath` still returns a
  relative path regardless of base.
- `tests/library-roots.test.mjs`: system paths are refused, relative paths are
  refused, a missing directory is refused, a real writable temporary directory
  is accepted. Runs against the real helper with real directories.
- `tests/season-files.test.mjs`: `selectSeasonFiles` returns one file per
  episode, keeps the largest per episode number, skips unparseable names,
  skips other seasons, and returns empty for a pack with no episodes.
- `tests/quality-label.test.mjs`: every resolution, codec, and channel mapping,
  plus omission on missing data.
- `tests/acquisition-children.test.mjs`: child asset progress rolls up to
  importing, stored, and failed correctly, including the partial case.
- `tests/rendered-html.test.mjs` extended: the status route requires a signed-in
  user, and omits `path` for non-admins.

## Rollout

New columns are added by the same defensive `ALTER TABLE ... ADD COLUMN` pattern
already used for `acquisitions.attempts`, so existing databases upgrade in
place. `media_assets` gains `acquisition_id TEXT`, `season_number INTEGER`,
`episode_number INTEGER`, and `verified_at TEXT`. `db/schema.ts` mirrors them.

No new environment variables. `NOVI_LIBRARY_ROOT` remains the default base and
the fallback before the first tick.
