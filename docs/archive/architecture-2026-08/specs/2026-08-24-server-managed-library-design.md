# Server-Managed Library, Consolidated Playback, and Admin Roles

Date: 2026-08-24
Status: Approved for implementation

## Problem

Novi currently exposes two competing actions on every title. `Watch Now`
streams a release through TorBox and writes nothing to disk. `Request`
downloads the release into the Novi library. End users have no way to know
which one they want, and the choice is not theirs to make: whether a title is
kept on the server is an operator decision, not a viewer decision.

Three further gaps follow from the same root:

1. Library downloads are conducted by the browser. `services/media-worker.mjs`
   performs the transfer on the server, but nothing advances an acquisition
   from `preparing` to `importing` except a browser polling
   `GET /api/v1/acquisition/requests/{id}` every three seconds. Closing the tab
   strands the download.
2. Stored files land at `{root}/{mediaType}/{tvdbId}/{jobId}/{fileName}`. The
   UUID path segment makes the library unreadable to humans and unusable by
   any other media application.
3. There is no role between "server owner" and "everyone else", so there is no
   one who can be trusted with retention decisions.

## Goals

- One `Play` action for every viewer on every title, season, and episode.
- Retention (does this file live on the server?) is an admin-only decision,
  expressed as policy, not as a one-shot request.
- Downloads are conducted entirely by the server and are independent of
  playback and of any connected browser.
- Admins define the on-disk folder structure and file naming per media type.
- Any user can be granted admin.
- A viewer can start an in-progress title from the beginning.
- A viewer can mark a movie, episode, season, or whole series watched.

## Non-Goals

- Audiobook browsing, metadata, acquisition, or playback. Audiobooks get
  configurable folder and naming rules only; nothing populates them yet.
- Migrating files already stored under the legacy UUID layout. Assets resolve
  by id through the worker's job sidecar, so existing files keep playing.
- A general background job framework. The scheduler added here does one thing.
- Quality profiles, upgrade-on-better-release, or multi-file seasons.

## Architecture

### Component responsibilities

| Component | Owns |
|---|---|
| `services/media-worker.mjs` | The filesystem. Transfers, FFprobe verification, atomic promotion, deletion, and the periodic tick that wakes the web app. |
| `modules/acquisition/*` (web app) | TorBox, indexers, the acquisition state machine, retention reconciliation. |
| `modules/library/layout.ts` (new) | Rendering a metadata record into a safe relative path. Pure function, no I/O. |
| D1 | Acquisition rows, retention policies, media assets, server settings, playback progress. |

The web app remains the only component that knows about TorBox and indexers.
The worker remains the only component that touches the filesystem. The tick is
the single new edge between them, and it points from worker to web app so the
web app never needs to be reachable on a schedule from outside.

### The tick

```
media-worker.mjs (long-running)
   | every NOVI_ACQUISITION_TICK_MS (default 15000)
   +--> POST {NOVI_APP_URL}/api/v1/acquisition/tick
            Authorization: Bearer {NOVI_MEDIA_WORKER_TOKEN}
```

`POST /api/v1/acquisition/tick` is a plain route handler. It:

1. Rejects any request without the worker bearer token (401). It performs no
   user authentication and returns no user data.
2. Reconciles retention policies: for every policy with `keep = 1` that has no
   `stored` media asset and no live acquisition, it inserts an `acquisitions`
   row in state `searching`.
3. Advances a bounded batch of live acquisitions (`searching`, `preparing`,
   `importing`) through the existing `progressLibraryRequest` logic, subject to
   the concurrency limit below.
4. Returns `{ reconciled, advanced, active, failed }` for observability.

The route is single-flight per process: an in-flight tick causes a subsequent
tick to return `{ skipped: true }` immediately rather than queue. The worker's
timer is `unref`'d and skips its own tick while a previous request is
outstanding, so a slow web app cannot accumulate a backlog of ticks.

The tick is the only writer that starts new transfers. `startWatch` continues
to stream without ever writing to disk.

### Concurrency, retries, and failure

- At most `server_settings.library_concurrency` acquisitions (default 2,
  admin-configurable 1..8) may be in `importing` at once. Others wait in `preparing`.
- A failed acquisition records `attempts` and `next_attempt_at`. Retry backoff
  is 1, 5, and 15 minutes. After the third failure the row parks in `failed`
  with its reason and is not retried automatically.
- Marking a series expands to one acquisition per season, all inserted at once
  but drained at the concurrency limit.
- Restart safety already exists: the worker persists job state under
  `.novi-jobs` and resumes partial transfers by byte range. Acquisition rows in
  `importing` are re-driven by the next tick after a restart.

### Retention policy

New table `retention_policies`:

| Column | Notes |
|---|---|
| `id` | uuid |
| `tvdb_id`, `media_type` | title identity |
| `scope` | `title` or `season` |
| `season_number` | null for `title` scope |
| `keep` | 0/1 |
| `title`, `year`, `imdb_id` | denormalized so the tick can build an indexer query without a TVDB round trip |
| `created_by`, `created_at`, `updated_at` | audit |

Unique on `(tvdb_id, media_type, scope, ifnull(season_number, -1))`.

Resolution for a given episode, most specific first:

```
season policy -> title policy -> global default (server_settings.library_keep_default, default "none")
```

Turning a policy off stops future transfers and leaves stored files in place.
Deleting a stored file is a separate, explicitly confirmed admin action.

### Library layout

New table `server_settings (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT)`
holds every server-wide operator setting. Three keys are defined here:

| Key | Value | Default |
|---|---|---|
| `library_layout` | JSON document below | the defaults below |
| `library_keep_default` | `"none"` or `"all"` | `"none"` |
| `library_concurrency` | integer 1..8 as text | `"2"` |

`library_layout`:

```json
{
  "movie":     { "folder": "movies",     "template": "{Title} ({Year})/{Title} ({Year}){ext}" },
  "series":    { "folder": "tv",         "template": "{Title} ({Year})/Season {Season:00}/{Title} - S{Season:00}E{Episode:00} - {EpisodeTitle}{ext}" },
  "audiobook": { "folder": "audiobooks", "template": "{Author}/{Title}/{Title}{ext}" }
}
```

Tokens: `{Title}`, `{Year}`, `{Season}`, `{Episode}`, `{EpisodeTitle}`,
`{TvdbId}`, `{ImdbId}`, `{Author}`, `{ext}`. A `:00` suffix zero-pads a numeric
token to that width. `{ext}` is the lowercased extension of the source file
including its dot (`.mkv`), or `.bin` when the source has none. `{Author}`
has no source today and renders empty until audiobooks exist.

`renderLibraryPath(layout, record)` in `modules/library/layout.ts` is pure and
returns a relative POSIX path. It is the only producer of library paths.

Safety rules, all enforced in `renderLibraryPath` and independently re-verified
in the worker:

- Token *values* have `/`, `\`, and control characters replaced with `-`; the
  template supplies structure, substituted values never can.
- Every path segment is trimmed of leading/trailing dots and spaces, rejected
  if it is `.` or `..`, mapped away from Windows reserved device names
  (`CON`, `PRN`, `AUX`, `NUL`, `COM1`-`COM9`, `LPT1`-`LPT9`), and clamped to
  200 characters.
- An unknown token renders as empty, never as its literal source text.
- A template that renders to an empty path, or to more than 8 segments, is
  rejected at save time with a validation error.
- The worker resolves `join(root, relativePath)` and refuses to write unless
  the resolved path is still inside `root`. This check does not trust the web
  app.

The Settings UI renders a live preview from a fixed sample record so an admin
sees the resulting path before saving.

### Worker protocol change

`POST /v1/import/jobs` accepts `relativePath` (a rendered, validated relative
path) in place of deriving `{mediaType}/{tvdbId}/{id}/{fileName}`. The worker
re-validates containment, creates parent directories, stages to
`.staging/{id}.partial`, probes, and atomically renames into place. The
`.novi-jobs/{id}.json` sidecar continues to record the absolute target so
`GET /v1/assets/{id}` and HLS playback are unaffected.

`DELETE /v1/assets/{id}` is added: it removes the stored file, its
`.novi.json` metadata sidecar, and now-empty parent directories up to (but not
including) the media-type root, then marks the job `deleted`.

### Roles

`NoviUser.role` becomes `"owner" | "admin" | "member"`.

- `getNoviUser` reads `app_metadata.novi_role`. The configured owner email
  always resolves to `owner` regardless of stored metadata.
- `isAdmin(user)` is `role === "owner" || role === "admin"` and is the only
  check call sites use.
- `PATCH /api/v1/auth/users` (owner only) sets a target user's `novi_role` to
  `admin` or `member`. The owner cannot demote themselves; the route returns
  409 rather than locking the server out.
- `listServerUsers` reports the stored role instead of inferring from email.
- With Supabase unconfigured, `getNoviUser` returns the local owner, so a
  single-user install has an admin without any setup.

### API surface

| Route | Auth | Purpose |
|---|---|---|
| `POST /api/v1/acquisition/tick` | worker token | advance the queue |
| `GET /api/v1/library/layout` | admin | read layout + concurrency + keep default |
| `PUT /api/v1/library/layout` | admin | validate and save them |
| `GET /api/v1/library/retention?tvdbId=&mediaType=` | admin | policies + stored state for one title |
| `PUT /api/v1/library/retention` | admin | set one policy; `keep=true` enqueues immediately |
| `DELETE /api/v1/library/assets/{assetId}` | admin | remove a stored file from disk |
| `PATCH /api/v1/auth/users` | owner | grant or revoke admin |
| `PUT /api/v1/playback/progress/bulk` | signed-in user | mark many keys watched/unwatched at once |

`POST /api/v1/acquisition/requests` is removed along with its client caller.
`GET /api/v1/acquisition/requests/{requestId}` is retained read-only so an
admin UI can show per-acquisition status.

### Playback changes

**Start from beginning.** `playbackHref` accepts `resume: false` and appends
`resume=0`. The watch pages parse it and pass `resumeFromStart` to
`NoviPlayer`, which skips the saved-position seek at `player.tsx:190-191`.
Nothing else about progress saving changes: starting over still records
progress from the new position.

**Consolidated action.** `TitleActions` and `EpisodeActions` render a single
`Play` button. `RequestButton` is deleted. Admin-only retention controls render
beside `Play` on the title page and in each season's `<summary>`.

**Watched state.** `setPlaybackWatchedMany(contexts, completed)` writes all
affected keys locally in one pass and issues one bulk request. The title page
gains "Mark series watched/unwatched"; each season header gains the same for
its episodes.

## Data flow: admin marks a season to keep

```
1. Admin PUT /api/v1/library/retention {tvdbId, series, scope: season, season: 2, keep: true}
2. Route verifies isAdmin, upserts retention_policies, inserts acquisitions(searching)
3. Route returns immediately. Admin may close the browser.
4. tick: searching -> search indexers -> submit to TorBox -> preparing
5. tick: TorBox not ready -> stays preparing (progress recorded)
6. tick: TorBox ready -> renderLibraryPath -> worker POST /v1/import/jobs -> importing
7. worker: transfers, FFprobes, renames into tv/Show (2019)/Season 02/...
8. tick: worker reports stored -> media_assets + media_files rows -> stored
9. Any later Play resolves the local asset first and streams from disk
```

## Error handling

- Tick errors are contained per acquisition; one failing row cannot abort the
  batch. The route always returns 200 with counts unless auth fails.
- Indexer and TorBox errors already surface as `AcquisitionError` with a status
  and code; the tick records the message on the row and applies backoff.
- Worker unreachable: retention writes still succeed and rows wait in
  `searching`; the Settings storage card already reports worker health.
- Layout validation failures return 422 with the offending token or segment.
  A saved layout is never partially applied.
- Deleting an asset that is missing on disk still clears the database rows and
  returns 204, so a manually deleted file cannot wedge the UI.

## Testing

Tests are `node --test` files under `tests/`, matching existing convention.

- `tests/library-layout.test.mjs` — token substitution, `:00` padding, unknown
  tokens, separator injection through token values, `..` segments, reserved
  device names, length clamping, depth limit, containment rejection.
- `tests/retention-policy.test.mjs` — season overrides title overrides global;
  toggling off leaves assets; series expansion produces one policy per season.
- `tests/acquisition-tick.test.mjs` — reconciliation enqueues only missing
  titles; concurrency limit is respected; backoff schedule; a throwing
  acquisition does not abort the batch; single-flight returns `skipped`.
- `tests/accounts-roles.test.mjs` — `isAdmin` matrix; owner email always owner;
  self-demotion returns 409; member receives 403 from admin routes.
- `tests/playback-resume.test.mjs` — `resume=0` round-trips through
  `playbackHref` and suppresses the seek; bulk watched marks and clears.

Existing tests must continue to pass unchanged.

## Rollout

`ensureNoviSchema` gains the new tables with `CREATE TABLE IF NOT EXISTS`, so
an existing database upgrades on first request. New columns on `acquisitions`
(`attempts`, `next_attempt_at`) are added defensively and default to safe
values. Drizzle schema in `db/schema.ts` is updated to match.

New environment variables, all optional with defaults:

```
NOVI_APP_URL=http://127.0.0.1:3000
NOVI_ACQUISITION_TICK_MS=15000
```
