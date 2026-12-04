# Test suite triage — 2026-12-03

Goal: shorten the `Application checks` job that gates merges into `main`,
and remove tests that cost more than they protect.

## Outcome (branch `test-suite-triage`)

| Change | Effect |
| --- | --- |
| Test files run in parallel (`npm test`); `npm run test:serial` keeps the old mode | 229s → 56s at the CI runner's concurrency of 3 |
| Fake Supabase outages return 500, not 503 | 37s of real retry back-off removed |
| `freshPGlite()` (`tests/fixtures/pglite.mjs`) loads a pre-initialised data directory | about 0.6s saved per test database, each test still gets its own |
| Code left behind by retired features removed, with its 13 tests | 1,795 → 1,782 tests, all passing |

Locally, `npm test` (build plus tests) went from about 245s to 40s.

Removed as dead (no production caller): the TV home snapshot cache and TV
route helpers (React TV interface retired 2026-11-13), `clientEvents` (settings
event feed retired 2026-10-21), the adaptive HLS ladder, trickplay and
reconciliation helpers (never wired up after the 2026-08 cutover),
`createClientNetworkContext`, `skippedPosition`, `preferDownloadCandidates`,
`toPublicMediaSource` and `torBoxSourceKey`.

Kept on purpose:

- `isDirectCompatible`: a thin wrapper, but its tests exercise the live
  `inspectDirectCompatibility` check.
- `selectBestRelease` and `selectBestSubDlFile`: entry points for the matching
  contract and matrix suites.
- `assignSearchProfile` and `listProfileAssignments`: setup for larger
  profile tests. Removing them means rewriting those tests.
- `resolveRetention` (season policy beats title policy) has **never** had a
  production caller. Title-scope retention enqueues the whole title even when
  a season says not to keep it. This needs an owner decision: either wire the
  rule in or delete it. It is not a test cleanup.

## FFmpeg in CI

FFmpeg is the self-hosted media worker's encoder and prober (`services/`). It
probes local files, encodes the v1 compatible-HLS fallback for local library
playback (`/v1/playback/:asset/hls`, still used by `modules/library/client.ts`),
runs v2 transcodes, and converts downloads to H264/AAC MP4. The hosted
Cloudflare app never runs it.

Only 3 test files need the binaries, and all of them cover live paths:

| File | What it checks with real FFmpeg | Serial time |
| --- | --- | --- |
| `media-worker-playback` | v1 HLS: VOD playlist ahead of the encoder, encoder stop and idle reaping, advertised vs real segment durations, no restart on re-read, stale segment cleanup, seeking | 6.6s |
| `media-worker-v2-playback` | v2 aligned segments before encoding finishes; HEVC audio conversion to decodable fMP4 | 3.3s |
| `download-worker` | exported MP4 is H264/AAC, owner checks, range transfer, cancellation | under 1s |

Five other files only mention FFmpeg: plans, the installer's pinned build, or
a deliberately missing `ffprobe`.

The tests are worth keeping. The cost is the apt install of 37s on every run,
which sits on the critical path. Options, from least to most change:

1. Start the apt install in the background at the start of the job and wait
   for it just before `npm test`. It overlaps with `npm ci` and `tsc`.
   **Done** (owner approved 2026-12-04).
2. Cache a pinned static FFmpeg build with `actions/cache`.
3. Move the three files into their own parallel job.

## Where the time goes

CI run 46753350905 (2026-12-01) took 6m20s for `Application checks`. The
two `Cloud artifact` jobs run in parallel and finish in about 2 minutes, so they
are not on the critical path.

| Step | Time |
| --- | --- |
| `npm ci` | 54s |
| `tsc --noEmit` | 9s |
| FFmpeg apt install | 37s |
| `npm test` (build + tests) | 4m24s |

Locally the build takes 16s and the tests take 229s: 290 files and 1,795 tests,
all passing. `npm test` passes `--test-concurrency=1`, so the 290 files run
one at a time even though each already runs in its own process. The flag
arrived in `9801d2d` (Jellyfin cutover, 2026-08-26) and the commit gives no
reason for it.

Cost by file type, measured one file at a time. A file can fall into more
than one group.

| Kind | Files | Serial time |
| --- | --- | --- |
| Uses PGlite (in-memory Postgres) | 56 | 120s |
| Transpiles TypeScript in a `vm` | 73 | 70s |
| FFmpeg media worker | 8 | 17s |
| Imports the built Worker (`dist/server`) | 11 | 15s |
| None of the above | 137 | 36s |

213 of the 290 files finish in under 0.7s. Most of that time is Node startup.

## Levers, ranked by payoff

### 1. Run test files in parallel (about −2.5 min in CI)

The full suite passed five times in a row with files in parallel, with no
failures:

| Concurrency | Wall time |
| --- | --- |
| 1 (current) | 229s |
| 4 (CI runner vCPUs) | 68–70s |
| 8 | 47s |

Proposed change: drop `--test-concurrency=1` and let Node use its default of
CPU count − 1, which is 3 on the 4-vCPU `ubuntu-24.04` runner. Keep a serial
`test:serial` script for debugging. Risk: tests that change `process.env` or
`globalThis.fetch` stay safe because each file runs in its own process. Shared
on-disk state, such as temp directories or `.wrangler` files, could still
collide. No collisions appeared in five runs, but watch the first CI runs.

### 2. Stop real 503 retry back-off in fake Supabase servers (−36s serial)

`@supabase/postgrest-js` retries GET requests that return 503 or 520 three
times, waiting 1s, 2s and 4s. Tests that simulate a storage outage by
returning 503 wait through those real delays:

| Test | Time | Cause |
| --- | --- | --- |
| `cloud-indexer-policies` › outages … cannot resurrect defaults | 21.1s | 3 outage reads × 7s |
| `server-configuration` › outages preserve environment … | 7.0s | 1 outage read |
| `cloud-deployment-boundaries` › cloud direct setting … storage outages | 7.0s | 1 outage read |

The fix is a test-only change: simulate the outage with a status the client
does not retry (500), or turn retries off in the client the tests use.

**Production note, needs an owner decision:** the same retry also runs in
production. Each failed GET to Supabase can use up to 4 subrequests and wait
up to 7s of wall time. Under the Workers Free limit of 50 subrequests, this
can multiply the cost of an outage. Consider `retry: false` on the server's
Supabase client. That changes runtime behaviour, so it stays out of this
cleanup. **Decision (2026-12-04):** the owner keeps the retry, so a brief
Supabase blip does not surface as an error.

### 3. Reuse PGlite instances (about −45s serial, about −12s parallel)

Starting a new `PGlite()` takes about 0.76s, or 1.06s for the first one in a
process. About 78 top-level tests take 0.65–2s, and nearly all of them create
their own database. Most schema tests apply a single migration to a fresh
instance. Options:

- Create one instance per file and isolate each test in its own schema, or in
  a transaction that rolls back.
- Group schema checks for the same migration into one file. Examples:
  `supabase-*-schema`, the `*-migration` cases in `error-reports`,
  `subtitle-discovery` and `my-content-collections`.

### 4. Smaller CI items

- Install FFmpeg only for the media-worker files, or cache the `.deb`s (−30s).
  Only 8 files need it.
- `page-skeleton` takes 5.6s for 4 tests. It re-imports the built Worker with a
  cache-busting query for every request, which re-evaluates the 428 KB bundle.
  `rendered-html`, `playlists-api` and `auth-fail-closed` do the same. Import
  once per file unless a test needs fresh module state.
- `media-worker-tick` (2.8s) and `media-worker-playback` (6.6s) spend most of
  their time in real timers and encoder reaping. Check whether the timers can be
  injected.

## Test effectiveness

- No two test files share a test name, so there is no exact duplication.
- Source-text assertions: 655 `assert.match`/`doesNotMatch` calls, against 7,686
  behavioural asserts. Most of them read `.tsx`, `.css` or launcher source and
  match it with regexes. They are fast (milliseconds), so removing them saves
  maintenance, not CI time. They break on harmless refactors and can pass when
  the behaviour is wrong. These 9 files rely on them most, with more regex
  checks than behavioural ones:

  | File | Tests | Regex | Behavioural |
  | --- | --- | --- | --- |
  | page-skeleton | 4 | 12 | 3 |
  | mobile-books | 7 | 19 | 1 |
  | continue-details-navigation | 3 | 10 | 0 |
  | ios-touch-ui | 6 | 9 | 7 |
  | tizen-app | 6 | 9 | 8 |
  | account-enrollment-origin | 5 | 8 | 4 |
  | admin-settings-boundary | 3 | 4 | 0 |
  | playback-dialog-portal | 1 | 3 | 0 |
  | title-start-over | 1 | 3 | 0 |

  Review each test: keep it if it pins a real past regression (for example a
  TV or legacy-browser constraint that cannot be rendered in Node), delete it
  if it only restates the implementation, and replace it with a behavioural
  test where that is cheap.
- Topic clusters to review for overlapping coverage: `retention-*` (6 files),
  `tv-*` (20), `playback-*`/`player-*` (28), `my-content-*` (14),
  `torbox-*` (11), `cloud-*` (20). This needs reading the files side by side.
  Timing data cannot show it.

## Slowest 30 files (run one at a time)

| File | Seconds | Tests | Kind |
| --- | --- | --- | --- |
| cloud-indexer-policies | 22.4 | 1 | pglite |
| cloud-deployment-boundaries | 7.7 | 8 | ts-vm, source-regex |
| server-configuration | 7.3 | 1 | — |
| media-worker-playback | 6.6 | 8 | ffmpeg |
| media-worker-library | 6.1 | 9 | ffmpeg |
| page-skeleton | 5.6 | 4 | built-worker, source-regex-heavy |
| rendered-html | 4.7 | 77 | built-worker |
| cloud-maintenance | 4.5 | 11 | pglite, ts-vm |
| tv-pairing-exchange-db | 4.4 | 5 | pglite |
| retention-recovery | 3.8 | 2 | pglite×2 |
| media-worker-v2-playback | 3.3 | 2 | ffmpeg |
| watch-selection-flow | 3.1 | 39 | ts-vm |
| apply-migrations | 2.8 | 4 | pglite |
| media-worker-tick | 2.8 | 2 | — |
| error-reports | 2.7 | 13 | pglite, ts-vm |
| subtitle-discovery | 2.6 | 18 | pglite×2, ts-vm |
| my-content-collections | 2.2 | 15 | pglite×2 |
| torbox-cleanup | 2.1 | 5 | pglite×2 |
| introdb-app | 2.1 | 4 | pglite×2 |
| curated-link-dashboard | 2.1 | 2 | pglite×2 |
| supabase-torrent-curation | 2.1 | 4 | pglite×2 |
| cloud-job-queues | 1.9 | 1 | pglite |
| player-version-switch | 1.9 | 21 | ts-vm |
| playback-versions | 1.8 | 4 | pglite, ts-vm |
| next-episode-preparation | 1.8 | 5 | pglite, ts-vm |
| cloud-activity | 1.8 | 3 | pglite |
| my-content-video-names | 1.8 | 8 | pglite, ts-vm |
| playback-version-maintenance | 1.8 | 6 | pglite, ts-vm |
| viewing-history | 1.7 | 2 | pglite, ts-vm |
| my-content-artwork | 1.7 | 8 | pglite, ts-vm |

## Proposed order of work

1. Turn on parallel test files and the 503 → 500 fixture change. This is
   low-risk, removes about 3 minutes from CI and touches no behaviour.
2. Review the 9 source-regex-heavy files and delete or replace their tests.
3. Share PGlite instances in the schema-heavy files.
4. Narrow the FFmpeg install, and import the built Worker once per file.
5. Review the topic clusters for overlap.
