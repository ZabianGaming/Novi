# Novi code audit and remediation plan (2026-11-13)

Audience: an LLM working on a fresh branch off `main`. Each task below is self-contained: it names the files, the exact change, the verification command, and the commit message. Work through one **work package (WP)** at a time; each WP is a coherent chunk that touches one area of the codebase and can be committed and tested on its own. Order within a WP matters; order between WPs does not, except where a dependency is called out.

Baseline at audit time (commit `8904471` on `main`):

| Check | Result |
|---|---|
| `npx tsc --noEmit` | passes, 0 errors |
| `npx eslint .` | 10,129 problems, 9,840 of which come from untracked `.wrangler/` build junk (see WP-0). Real source problems: 22 `no-img-element` warnings, 17 `no-unused-vars` and 2 `no-redeclare` in `installer/webos/standalone/*.js`. |
| `npm test` | 232 test files; run after each WP. Needs `ffmpeg`/`ffprobe` on PATH. |
| Source size | `app/` 15.0k lines, `modules/` 13.8k, `services/` 1.6k, `scripts/` 2.0k, `installer/` 3.4k, `tests/` 20.7k |
| Dead-code scan (knip) | 16 unused files, 32 unused exports, 69 unused exported types, 2 unused devDependencies (one false positive) |
| Clone scan (jscpd, >=60 tokens) | 19 clones, most in `app/api/**/route.ts` |

Rules for the executing model:

1. Read `AGENTS.md` first. Do not merge or push `main`. Work on the feature branch; commit per task or per WP; push the branch; run `npm run deploy:cloud -- preview` only after the whole branch passes checks (per `AGENTS.md`).
2. After every WP: `npx tsc --noEmit && npm run lint && npm test`. `npm run lint` is only meaningful after WP-0 task 0.1.
3. Preserve behaviour. Every task here is a refactor, deletion of verified-dead code, or hygiene fix. If a change forces a behaviour change, stop and report rather than improvise.
4. Repo style: dense single-line functions are the house style. Do not reformat files you are not otherwise changing. Keep imports relative inside `modules/` (with `.ts` extension where the file already uses it) and `@/` inside `app/`.
5. When a task says "delete", also delete tests that exist only to cover the deleted code, and remove the `CHANGELOG.md` entry obligation by adding one summary entry per WP at the top of `CHANGELOG.md` in the existing format (`## YYYY-MM-DD - Title` followed by bullets).
6. Items marked **OWNER DECISION** must not be executed without the owner's confirmation. Implement everything else, then list the owner decisions in the final report.

---

## WP-0: Tooling hygiene (do first; unblocks lint for everything else)

### 0.1 ESLint lints build junk, making `npm run lint` unusable

- **Where:** `eslint.config.mjs`, `globalIgnores([...])` array (lines 11-21).
- **Problem:** `.wrangler/**`, `.vite/**`, `work/**`, `outputs/**`, `tools/curation-desktop/**` (Rust project frontend built separately) are not ignored. 9,840 of 10,129 lint errors come from `.wrangler/*-output/assets/*.js` and a Chrome profile dumped under `.wrangler/`. CI (`.github/workflows/cloud-release.yml`) only lints a hand-picked list of scripts because full lint is unusable.
- **Change:** add `".wrangler/**"`, `".vite/**"`, `"work/**"`, `"outputs/**"`, `"tools/**"`, `"knip.json"` to `globalIgnores`. Also add `"public/offline-sw.js"` ONLY if it still fails after the fix (service-worker globals are already enabled; verify first).
- **Verify:** `npx eslint . 2>&1 | tail -3` must report only the `installer/webos/standalone/*.js` errors (fixed in 0.3) and `@next/next/no-img-element` warnings (handled in 0.4).
- **Commit:** `Ignore local build output in ESLint`.

### 0.2 `.vite/` is untracked but not ignored; three release scripts special-case it

- **Where:** `.gitignore`; `scripts/build-webos.mjs:54`, `scripts/deploy-cloud.mjs:32`, `scripts/release-webos.mjs:25`.
- **Change:** add `/.vite/` to `.gitignore` under the `# next.js` block. Then simplify the three scripts: replace `.split(/\r?\n/).some(line => line && line !== "?? .vite/")` with `.trim().length > 0` (the directory is now ignored, so `git status --porcelain` no longer lists it). Keep the surrounding error messages unchanged.
- **Verify:** `git status --short` shows nothing for `.vite/`; `node --test tests/cloud-release.test.mjs` passes (it exercises the dirty-tree guard in `deploy-cloud.mjs`; if it asserts on `.vite` handling, update the fixture to the new rule).
- **Commit:** `Ignore the Vite cache instead of special-casing it in release scripts`.

### 0.3 Lint errors inside the shared TV client

- **Where:** `installer/webos/standalone/launcher.js` lines 52, 61, 124, 534, 1268, 1385, 1427, 1493, 1924, 2007, 2065; `installer/webos/standalone/player.js` lines 24, 33, 67, 71, 131, 573.
- **Change:**
  - Every `catch (error) { ... }` where `error` is unused: change to `catch { ... }`. Optional catch binding shipped in Chromium 66; the minimum TV target is Chromium 68 (webOS 5, see `docs/tv/lg-browser-compatibility.md:5`) and Tizen 6 runs Chromium 76, so this is safe. These files are not transpiled, so do not use any syntax newer than Chromium 68. If a given catch exists only to swallow, keep the existing `/* reason */` comment.
  - `launcher.js:1493` unused parameter `state`: remove it from the function signature and from the single call site (grep the function name).
  - `launcher.js:1924` `position` redeclared and `launcher.js:2007` `target` redeclared: rename the inner declaration (`position2`→ something meaningful like `savedPosition`, `target`→`focusTarget`) or hoist to a single `let`. Read 15 lines of context before choosing.
- **Verify:** `npx eslint installer/webos/standalone/` clean; `node --test tests/webos-app.test.mjs tests/hosted-tv.test.mjs tests/tv-pairing-ui.test.mjs`.
- **Commit:** `Fix lint errors in the shared TV client`.

### 0.4 `@next/next/no-img-element` warnings (22 files)

- **Where:** every `app/**/*.tsx` listed by `npx eslint app --rule '@next/next/no-img-element: error' -f unix`.
- **Context:** the project runs on vinext/Cloudflare, not Next's image pipeline; `<img>` is intentional. Do not convert to `next/image`.
- **Change:** in `eslint.config.mjs` add after `next.configs["core-web-vitals"]` a block `{ rules: { "@next/next/no-img-element": "off", "@next/next/no-html-link-for-pages": "off" } }` with a one-line comment explaining vinext serves images directly. Remove any now-redundant `// eslint-disable-next-line @next/next/no-img-element` comments (grep for them).
- **Verify:** `npx eslint app` prints nothing.
- **Commit:** `Disable Next image lint rules that do not apply to vinext`.

### 0.5 Remove leftover template/scaffold files

- **Where:** `examples/d1/**` (template from the vinext starter; nothing imports it), `db/index.ts` (unused; the app uses raw D1 SQL via `modules/persistence.ts`), `drizzle.config.ts`, `drizzle/**`, `db/schema.ts`.
- **Check before deleting:** `build/sites-vite-plugin.ts:30-40` copies the `drizzle/` folder into the local Sites output. Read that block. If it is only `if (await exists(drizzleSource))` guarded copying, delete the `drizzle` copy block too and the `drizzle-orm`/`drizzle-kit`/`db:generate` entries from `package.json`. `@electric-sql/pglite` is likely only used by drizzle; grep `pglite` and remove if unused.
- **OWNER DECISION:** deleting `drizzle/` migrations removes a historical D1 schema snapshot. Docs reference `docs/archive/cloud-migration/d1-removal-plan.md`; read it first. If the owner wants to keep history, leave `drizzle/` and only delete `examples/d1` and `db/index.ts`.
- **Verify:** `npx tsc --noEmit`; `npm run build`; `node --test tests/cloud-build-profile.test.mjs`.
- **Commit:** `Remove unused D1/drizzle scaffolding`.

### 0.6 `package.json` devDependency review

- knip flagged `@tailwindcss/postcss` and `@webos-tools/cli`. Both are **false positives** (`postcss.config.mjs` and `scripts/build-webos.mjs:46` use them). Do nothing except note it.
- `core-js` is a runtime dependency; confirm it is referenced (`grep -rn "core-js" build app vite.config.ts`). If only `build/browser-compat.ts` uses it, leave it.

### 0.7 Stale README opener

- **Where:** `README.md:1-9`. Line 1 is a Books-feature paragraph pasted above the project description; line 9 says "currently contains the Phase 0 foundation".
- **Change:** move the Books paragraph under the feature bullet list as its own bullet; replace "currently contains the Phase 0 foundation and the first content-browser slices" with "provides". No other README edits.
- **Commit:** `Refresh the README introduction`.

---

## WP-1: API route layer — remove 70+ copies of the same helpers

Scope: `app/api/v1/**/route.ts` (115 files). Measured duplication: 73 private `problem()` helpers that differ only in `title`; 72 routes call `getNoviUser()` and hand-roll the 401; 30 hand-roll the admin 403; 22 repeat `const database = getRuntimeBindings().DB; if (!database && !cloudXEnabled()) return problem(503, ...)`; 43 repeat the `try { await request.json() } catch { return problem(400, ...) }` block; the literal header object `{ "cache-control": "private, no-store" }` appears 155 times with two spellings plus 50 `"no-store"` variants.

### 1.1 Create the shared HTTP helper module

- **Create:** `modules/http/problem.ts`

```ts
export const NO_STORE = { "cache-control": "private, no-store" } as const;
export interface ProblemOptions { title?: string; retryAfter?: number; extra?: Record<string, unknown>; cacheControl?: string }
/** RFC 9457 problem response. `code` becomes the `type` suffix and is stable API; never rename codes. */
export function problem(status: number, code: string, detail: string, options: ProblemOptions = {}) {
  const { title = "Request error", retryAfter, extra = {}, cacheControl = NO_STORE["cache-control"] } = options;
  return Response.json({ ...(retryAfter ? { retryAfterSeconds: retryAfter } : {}), type: `https://novi.local/problems/${code}`, title, status, detail, ...extra },
    { status, headers: { "content-type": "application/problem+json", "cache-control": cacheControl, ...(retryAfter ? { "retry-after": String(retryAfter) } : {}) } });
}
/** Bind a title once per route file: `const problem = problemFor("Playback settings error");` */
export function problemFor(title: string) { return (status: number, code: string, detail: string, options: Omit<ProblemOptions, "title"> = {}) => problem(status, code, detail, { ...options, title }); }
export function json(value: unknown, init: ResponseInit = {}) { return Response.json(value, { ...init, headers: { ...NO_STORE, ...(init.headers ?? {}) } }); }
export function noContent(headers: Record<string, string> = {}) { return new Response(null, { status: 204, headers: { ...NO_STORE, ...headers } }); }
/** Parse a JSON body or return a 400 problem. */
export async function readJson<T = unknown>(request: Request, onInvalid: () => Response): Promise<T | Response> { try { return await request.json() as T; } catch { return onInvalid(); } }
```

- **Create:** `modules/http/access.ts`

```ts
import { getNoviUser, type NoviUser } from "../accounts/supabase-server";
import { isAdmin } from "../accounts/roles";
import { getRuntimeBindings } from "../runtime";
import { problem } from "./problem";
type Gate = { title: string; signInDetail: string; adminDetail?: string };
/** 401 unless signed in; 403 unless admin when `adminDetail` is given. Returns the user or a Response. */
export async function requireUser(gate: Gate): Promise<NoviUser | Response> {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", gate.signInDetail, { title: gate.title });
  if (gate.adminDetail && !isAdmin(user)) return problem(403, "admin_required", gate.adminDetail, { title: gate.title });
  return user;
}
/** D1 binding, or 503 unless the named cloud store is enabled. */
export function requireStorage(cloudEnabled: () => boolean, code: string, detail: string, title: string): D1Database | undefined | Response {
  const database = getRuntimeBindings().DB;
  if (!database && !cloudEnabled()) return problem(503, code, detail, { title });
  return database;
}
```

- Note: `modules/http/` is a new folder; `modules/registry.ts` does not need a manifest for it (it is a utility, not a module with capabilities).
- **Verify:** `npx tsc --noEmit`.
- **Commit:** `Add shared problem-response and access helpers for API routes`.

### 1.2 Migrate routes in batches

For each route file in the batch:

1. Delete the local `function problem(...)`. Add `import { problemFor, json, noContent, readJson } from "@/modules/http/problem";` and `const problem = problemFor("<the title string that was in the deleted helper>");` at top level. Titles must stay identical (tests assert on them in places, e.g. `tests/cloud-playback-routes.test.mjs`).
2. Where the deleted helper took `retryAfter` or `extra` (e.g. `app/api/v1/acquisition/watch/route.ts:121`, `items/[itemId]/playback-info/route.ts:194`, `playback/sessions/[id]/direct-url/route.ts:45`), pass `{ retryAfter }` / `{ extra: { reasons } }` as the fourth argument. Note `watch/route.ts` uses `"cache-control": "no-store"` (not `private, no-store`) in its problem helper; pass `cacheControl: "no-store"` via `problemFor` wrapper or accept the `private, no-store` default (**preferred**: accept default; both are non-cacheable, and the proxy already sets private on authenticated routes. Grep tests for `"no-store"` assertions on this route first).
3. Replace `const user = await getNoviUser(); if (!user) return problem(401, ...)` (+ optional `if (!isAdmin(user)) return problem(403, ...)`) with `const access = await requireUser({ title, signInDetail: "...", adminDetail: "..." }); if (access instanceof Response) return access; const user = access;`. Keep the exact detail strings.
4. Replace the storage triad with `const storage = requireStorage(cloudXEnabled, "<code>", "<detail>", title); if (storage instanceof Response) return storage; const database = storage;`.
5. Replace `Response.json(x, { headers: { "cache-control": "private, no-store" } })` with `json(x)`; `new Response(null, { status: 204, headers: {...no-store} })` with `noContent()`.
6. Replace `let value: unknown; try { value = await request.json(); } catch { return problem(400, CODE, MSG); }` with `const value = await readJson(request, () => problem(400, CODE, MSG)); if (value instanceof Response) return value;`.

Batches (commit after each; run `npm test` after each):

- **1.2a Admin + tasks (9 files):** `admin/playback/settings`, `admin/torbox/settings` (both have an `admin()` local helper — delete it; its 503 branch becomes `requireStorage(cloudConfigurationEnabled, "settings_storage_unavailable", ...)`), `admin/tasks`, `admin/tasks/[taskKey]/runs`, `admin/task-runs`, `admin/task-runs/[runId]`, `admin/system/health`, `admin/system/metrics`, `admin/network/settings`.
- **1.2b Playback sessions (10 files):** everything under `playback/sessions/[id]/**`, `playback/progress`, `playback/progress/bulk`, `playback/resolve`, `playback/resume`. The 7 copies titled "Playback delivery error" (`playback/assets/**`, `playback/torbox/**`) share one `problemFor("Playback delivery error")`; put it in `modules/playback/delivery.ts` as `export const deliveryProblem = problemFor("Playback delivery error");` and import it.
- **1.2c Acquisition + library + downloads (≈20 files):** `acquisition/**`, `library/**`, `downloads/**`, `items/[itemId]/playback-info`.
- **1.2d Accounts, devices, profiles, playlists, watchlist, metadata, audiobooks, remaining (≈45 files).** `metadata/backdrop` and `metadata/card-artwork` are byte-for-byte identical except the method called and the response key; merge into one shared handler: create `app/api/v1/metadata/artwork-route.ts` exporting `artworkRoute(kind: "backdrop" | "card-artwork")` that returns the `GET` function, and have both `route.ts` files be one line: `export const GET = artworkRoute("backdrop");`.
- `app/api/v1/playback/progress/route.ts` and `progress/bulk/route.ts` duplicate the progress-key regex; move `PROGRESS_KEY` to `modules/playback/progress-record.ts` and import it in both.
- `app/api/v1/metadata/tvdb/browse`, `discover`, `search` share query-param validation of `type`/`genre` (jscpd lines 21-29 / 10-31 / 23-31). Extract `parseCatalogQuery(params)` into `modules/tvdb/query.ts` returning `{ mediaType, genres, ... } | Response`.

- **Verify per batch:** `npx tsc --noEmit && npm test`. Specifically watch `tests/cloud-playback-routes.test.mjs` (compiles routes with a stub `require` map — it will need `"@/modules/http/problem"` and `"@/modules/http/access"` added to its `dependencies` fixture, or the `compile()` helper's `require` must load them for real; prefer loading for real since they have no side effects).
- **Commit messages:** `Use shared route helpers in <area> routes`.

### 1.3 Final sweep

- `grep -rn "function problem(" app modules` must return 0. `grep -rn '"cache-control": "private, no-store"' app/api` should be near 0 (only non-JSON responses such as redirects/streams may keep literals; those may use `NO_STORE`).
- **Commit:** `Finish route helper migration`.

---

## WP-2: Acquisition service (`modules/acquisition/service.ts`, 787 lines)

Order matters within this WP. Run `npm run test:matching && node --test tests/source-preparation.test.mjs tests/watch-selection-flow.test.mjs tests/deleted-download-recovery.test.mjs tests/playback-versions.test.mjs` after each task; full `npm test` at the end.

### 2.1 Collapse the 10-positional-argument signatures

- **Where:** `inspectDownloads` (line 233), `findDownload` (660), `downloadMatchScore` (685), `inspectWatch` (216). Call sites at lines 78, 80, 101, 116, 195, 197, 212, 224, 228 all pass `input.title, null, input.season, input.episode, input.year, input.mediaType, input.absoluteEpisode, input.isAnime, input` — every positional value is a field of the trailing `selection`.
- **Change:**
  - New signature `inspectDownloads(downloads: TorBoxDownload[], selection: AcquisitionInput, jobId: string | null = null): WatchState`. Inside, derive `title/season/episode/year/mediaType/absoluteEpisode/isAnime` from `selection` at the top (`const { title, season, episode, year, mediaType, absoluteEpisode, isAnime = false } = selection;`). Remove the `selection ??= {...}` default branch (line 234) because `selection` is now required; the only caller that lacked a full selection is `inspectWatch` with `selection === undefined` — build the minimal selection there instead (`selection ?? { title, year: year ?? null, mediaType: mediaType ?? "series", season, episode, absoluteEpisode, isAnime, tvdbId: 0, scope: "", query: "" }`) so behaviour is unchanged.
  - Update all 9 call sites. Lines 116 and 224 pass a `jobId` (`String(download.id)` / `jobId`); the rest pass `null`.
  - `findDownload`: keep it exported (used by `matchingAirlockDownloads` and `startLibraryRequestLeased`/`progressLibraryRequestLeased` where there is no full selection). Add an options object overload instead of positional: `findDownload(downloads, match: { title; season?; episode?; year?; absoluteEpisode?; minimumAudioTier?; preferAnimeAudio?; mediaType? }, selection?)`. Update 4 call sites (lines 246-247, 271, 306, 671).
  - `downloadMatchScore`: same treatment, called from `findDownload` and line 305.
- **Verify:** tests above; `npx tsc --noEmit`.
- **Commit:** `Pass acquisition selections as objects instead of positional arguments`.

### 2.2 De-duplicate `startWatch` / `inspectTorBoxWatch` account inspection

- **Where:** lines 73-85 and 190-201 are the same block (listDownloads → filter by `preferCompatible` → `inspectDownloads` → retry without filter).
- **Change:** extract `async function inspectAccountDownloads(client: TorBoxClient, input: AcquisitionInput): Promise<{ downloads: TorBoxDownload[]; current: WatchState }>` and call it from both. `startWatch` keeps using `downloads` afterwards, so return both.
- **Commit:** `Share TorBox account inspection between watch paths`.

### 2.3 Stop constructing `TorBoxClient` per call

- **Where:** `new TorBoxClient()` appears 13 times in this file (lines 61, 73, 136, 190, 208, 218, 271, 304, 335, 526, 558, 596, 779) and 36 times across `app/`+`modules/`. Each construction re-reads configuration; `startWatch` alone can create 4.
- **Change (this file only):** every private function that needs a client takes `client: TorBoxClient` as its first parameter; the exported entry points (`startWatch`, `inspectTorBoxWatch`, `inspectWatch`, `preferredAirlockWatch`, `rejectWatchVersion`, `prepareWatchBackups`, `startLibraryRequest`, `progressLibraryRequest`, `runAcquisitionTick`) construct exactly one and pass it down. `playbackSelection` (line 779) gets `client` as an optional second parameter, defaulting to a new instance.
- **Commit:** `Reuse one TorBox client per acquisition request`.

### 2.4 Small cleanups in the same file

- Line 735: `const { dynamicRangeFromProbe } = await import("../profiles/dynamic-range.ts");` — the module is already statically imported on line 7. Add `dynamicRangeFromProbe` to that import and delete the dynamic import.
- Lines 379 and 381: the `policy` parameter type is written out twice inline. Add `export type RetentionTarget = { tvdbId: number; mediaType: "movie" | "series"; scope: "title" | "season"; seasonNumber: number | null; title: string; year: string | null; imdbId: string | null; isAnime?: boolean; episodeMap?: Array<{ episodeNumber: number; absoluteNumber: number }> }` once (check `modules/library/retention.ts` — `listKeptRetentionPolicies` returns this shape; if it already exports a matching type, import that instead) and use it in both signatures.
- `queueUpdate(database, "acquisitions", id, { ..., updated_at: new Date().toISOString() })` appears 14 times. In `modules/acquisition/cloud-queue.ts`, make `queueUpdate` set `updated_at` itself when the patch does not include it; then remove the field from all 14 call sites. Also delete the unused export `updateAcquisition` from `cloud-queue.ts` (0 references).
- `databaseBinding()`/`mediaBinding()` (lines 724-725) duplicate `modules/indexers/store.ts:126`. Move both to `modules/runtime.ts` as exports (`databaseBinding(): D1Database | null`, `mediaBinding(): R2Bucket | null`) and import them in both files.
- **Commit:** `Tidy acquisition service helpers`.

### 2.5 Split the file (optional but recommended; do after 2.1-2.4)

- `service.ts` mixes four concerns. Split without changing exports (re-export from `service.ts` so the 9 importers keep working):
  - `modules/acquisition/watch.ts`: `startWatch`, `inspectLocalWatch`, `inspectTorBoxWatch`, `inspectWatch`, `preferredAirlockWatch`, `rejectWatchVersion`, `prepareWatchBackups`, `inspectSavedTorBoxFile`, `rememberReadyTorBoxFile`, `startCuratedWatch`, `curatedPreview`, `promoteVerifiedLiveRelease`, `inspectDownloads`, `playbackSelection`, `selectionIdentity`.
  - `modules/acquisition/library-queue.ts`: `startLibraryRequest*`, `progressLibraryRequest*`, `enqueueRetention*`, `runAcquisitionTick*`, `bumpAttempts`, `persistLocalAsset`, `upsertPendingAsset`, `progressSeasonImport`, `findLocalAsset`, `existingAsset`, `retireReplacedAsset`, `publicRequest`, `acquisitionInputFromRow`, `yearFromRow`, `scopeFromQuery`, `parseEpisodeMap`.
  - `modules/acquisition/download-match.ts`: `findDownload`, `matchingAirlockDownloads`, `downloadMatchScore`, `mainVideoFiles`, `selectMediaFile`, `scopePatterns`, `allowedWatchFile`, `movieFileMatches`, `movieBasename`, `existingRelease`, `successPriority`, `existingFit`, `directCandidateHint`, `compatibleLocalDownload`, `localRangeAllowed`.
  - `modules/acquisition/submit.ts`: `submitBestTorrent`, `resolveConfiguredSource`.
  - `service.ts` keeps `AcquisitionInput`, `WatchState`, `AcquisitionError`, `AcquisitionRow` and re-exports.
- **Verify:** full `npm test`.
- **Commit:** `Split the acquisition service by concern`.

---

## WP-3: Provider clients (`modules/torbox/client.ts`, `modules/tvdb/client.ts`)

### 3.1 TorBox: duplicated download/file lookup and URL policy

- **Where:** `modules/torbox/client.ts`.
  - Lines 54-58 (`getProviderStreamSource`) and 217-222 (`getStreamSource`) repeat "get download, find file, 404/409/415". Extract `private async readyFile(torrentId, fileId): Promise<{ download: TorBoxDownload; file: TorBoxFile }>` throwing the same three errors; call from both (keep the `getStreamSource` try/catch that tolerates `torbox_request_failed >= 500`).
  - Lines 234-236 (`getEnglishSubtitleSource`) re-implement `getDownload`. Replace with `const normalized = await this.getDownload(torrentId);`.
  - Provider CDN host list `["torbox.app", "tb-cdn.io", "tb-cdn.earth", "tb-cdn.cx"]` appears at lines 66 and 346. Hoist to `const PROVIDER_CDN_DOMAINS` and a helper `isProviderCdnHost(hostname)` (which also encodes the `hostname !== "api.torbox.app"` exclusion used in both places).
  - "Configuration changed" check (lines 68 and 263) → `private assertConfigurationUnchanged()`.
  - `health()` and `supportsWebStreaming()` both call `user/me?settings=false`; have `health()` delegate to a shared `private async account()` that returns the payload, and let `supportsWebStreaming` use it too.
- **Verify:** `node --test tests/torbox*.test.mjs tests/provider-output*.test.mjs tests/stream-guard*.test.mjs` (list with `ls tests | grep -i torbox`).
- **Commit:** `Remove duplicated lookups and host policy in the TorBox client`.

### 3.2 TVDB: artwork fetch duplication and a no-op wrapper

- **Where:** `modules/tvdb/client.ts`.
  - `getBackdrop` (70-78) and `getCardArtwork` (80-90) issue the same two requests. Extract `private async artworkRecords(mediaType, id)` returning `[artworks, types]`.
  - `upcomingItem` (line 363) only forwards to `isUpcomingRelease`; replace the 6 uses with `isUpcomingRelease` and delete the wrapper.
  - `${mediaType === "movie" ? "movies" : "series"}` is computed 8 times; add `const resource = (mediaType: CatalogItem["mediaType"]) => mediaType === "movie" ? "movies" : "series";` at module scope and use it.
- **Verify:** `node --test tests/tvdb*.test.mjs tests/search-rank.test.mjs tests/discover*.test.mjs` (adjust to what `ls tests | grep -iE "tvdb|discover|search"` lists).
- **Commit:** `Tidy TVDB client request helpers`.

### 3.3 Client construction at call sites

- `new TorBoxClient()` 36×, `new LocalLibraryClient(...)` 40×, `new TvdbClient()` 25×. These are cheap objects but each `TorBoxClient` snapshots configuration, and tests substitute fetchers through the constructor. Do **not** introduce singletons (tests rely on construction). Instead, inside each route or service function, construct once at the top and pass down. Apply opportunistically while doing WP-1 and WP-2; no separate pass is required.

---

## WP-4: Dead code removal

All items below were verified by knip plus a manual grep across `app/ modules/ services/ scripts/ worker/ build/ public/ installer/ tests/`. "src=0 tests=0" means nothing imports the symbol.

### 4.1 Delete whole files with no importers

| File | Lines | Note |
|---|---|---|
| `app/chatgpt-auth.ts` | 90 | leftover from a ChatGPT-hosted auth experiment; `next/headers` based, never imported |
| `app/indexer-manager.tsx` | 121 | superseded by `app/settings/indexer-settings.tsx` |
| `app/indexer-search.tsx` | 99 | superseded by `app/torbox-streams.tsx` (jscpd shows the shared block) |
| `app/tvdb-search.tsx` | 92 | superseded by `app/catalog-search.tsx` |
| `modules/network/client.ts`, `modules/network/policy.ts`, `modules/network/circuit-breaker.ts` | 39 | an abandoned provider-network abstraction; only `tests/rendered-html.test.mjs:986` mentions the string "circuit-breaker" as a query-string label, not an import. Keep `modules/network/client-context.ts`, `connections.ts`, `private-host.ts` (used). |
| `modules/events/bus.ts` | 19 | `InMemoryEventBus` unused; the outbox (`outbox.ts`) is the real implementation |
| `db/index.ts` | 14 | see WP-0.5 |

- **Verify:** `npx tsc --noEmit && npm run build`.
- **Commit:** `Delete unused client components and network abstraction`.

### 4.2 Delete unused exports (keep the files)

Remove each symbol and its now-unused imports/private helpers:

- `app/catalog-card.tsx`: `ContentCard` (and the `CardItem` type if only it used it).
- `app/library-status.tsx`: `useLibraryStatus`, `storedEpisodeCount`, `AvailabilityLine`, `StatusEntry` type. Keep `formatSize` (1 user).
- `app/title-preview.ts`: `titlePreviewPath` is used only by a test. Check the test (`grep -l titlePreviewPath tests`); if the test only covers this helper, delete both.
- `app/viewing-history-client.ts`: `flushViewingHistory` re-export, test-only; keep if a test imports it from here, otherwise delete.
- `app/tv/title-controls.tsx`: `tvPreparationMessage`.
- `modules/accounts/client.ts`: `ACTIVE_ACCOUNT_KEY`, `ACCOUNTS_KEY` → make them module-private `const`s (they are used internally); delete `accountStorageKey`.
- `modules/accounts/tv-pairing.ts`: `pairingPollSeconds`.
- `modules/acquisition/direct-format.ts`: `withinConversionProfile`.
- `modules/acquisition/playback-profile.ts`: `isBrowserCompatibleDownload`.
- `modules/audiobooks/matching.ts`: `audiobookIdentityScore`.
- `modules/domain/ids.ts`: `parseOpaqueId` → make private (`taskRunId` IS used; knip mis-flagged it; keep).
- `modules/indexers/definitions.ts`: `builtInIndexerDefinitions` → private.
- `modules/indexers/native.ts`: `NativeIndexerError` (check whether it is thrown internally; if thrown, keep the class but drop `export`).
- `modules/library/playback-compatibility.ts`: `localAssetPlaybackDecision`.
- `modules/media-sources/cloud-store.ts`: `sourceResult` → private if used internally; `syncAssetSourceStreams` delete.
- `modules/media-sources/transient-registration.ts`: `canonicalVideoItemId`, `canonicalAudiobookItemId` → private if used internally, else delete.
- `modules/playback/bulk.ts`: `bulkKey` → private.
- `modules/playback/capabilities.ts`: `HTML5_BROWSER_PROFILE` → private if used by `decidePlayback`, else delete.
- `modules/playback/client-diagnostics.ts`: `PLAYBACK_DIAGNOSTIC_EVENTS`.
- `modules/playback/plan-types.ts`: `PLAYBACK_REASON_MESSAGES`.
- `modules/playback/policy.ts`: `DEFAULT_PLAYBACK_POLICY` → private.
- `modules/playback/session-types.ts`: `toPublicPlaybackSession` + `PublicPlaybackSessionDto`.
- `modules/playback/transcode-repository.ts`: `TRANSCODE_STATES` → private.
- `modules/profiles/search-profiles.ts`: `DEFAULT_SEARCH_PROFILE_ID` → private.
- `modules/retention/execution.ts`: `EXECUTABLE_RETENTION_CATEGORIES` → private.
- `modules/settings/runtime-configuration.ts`: `runtimeSettingDefinitions` → private.
- `modules/tasks/readiness.ts`: `cloudMaintenanceReadiness`.
- `modules/tasks/types.ts`: `toPublicTaskRun` + `PublicTaskRunDto`.
- `modules/acquisition/cloud-queue.ts`: `updateAcquisition` (if not already removed in 2.4).

Then the 69 unused exported **types** from the knip report (list reproduced at the end of this document, Appendix A): for each, remove `export` if the type is used inside its own file, otherwise delete it. Skip any type that a test imports.

- **Verify:** `npx tsc --noEmit && npm test`.
- **Commit:** `Remove unused exports`.

### 4.3 OWNER DECISION — retire the unused React TV interface

- **Finding:** `/tv` and `/tv/title/...` (`app/tv/page.tsx`, `app/tv/title/[mediaType]/[tvdbId]/page.tsx`) both `redirect()` to `/tv/app`, which serves the vanilla-JS client from `installer/webos/standalone/` (`app/tv/app/route.ts`, backend in `app/api/v1/tv/standalone/handler.ts`). The React TV screens are therefore unreachable except through `/tv/design` (a design-preview page):
  - Dead screens: `app/tv/browse.tsx`, `progressive-browse.tsx`, `progressive-loader.ts`, `search-screen.tsx`, `secondary-navigation.tsx`, `interface-settings.tsx`, `title-screen.tsx`, `title-navigation.tsx`, `interface-shell.tsx`, `browse-placeholder.tsx`, `loading.tsx`, `design/page.tsx`, `design/preview.tsx`, `design/preview.module.css`, plus focus/navigation helpers used only by them (`browse-focus.ts`, `title-focus.ts`, `grid-navigation.ts`, `region-navigation.ts`, `focus-viewport.ts`, `search-navigation.ts`, `title-preparation-lock.ts`, `featured-carousel.tsx`, `artwork.tsx`, `icons.tsx`, `controls.tsx`) and their CSS modules (`browse.module.css`, `interface.module.css`, `secondary.module.css`, `title-screen.module.css`, `cinematic.module.css`, `foundation.module.css`). About 1,150 lines of TS/TSX plus CSS.
  - Still live and must stay: `app/tv/hosted-document.ts`, `home-data.ts`, `home-cache.ts`, `browse-model.ts`, `progressive-model.ts`, `interface-model.ts`, `title-model.ts`, `secondary-model.ts`, `mode.ts`, `remote.ts`, `navigation.ts`, `webos.ts`, `bootstrap.ts`, `player-controls.tsx`, `player-interaction.ts`, `recovery-screen.tsx`, `title-controls.tsx`, `title-preparation.tsx`, `connect/**`, `error.tsx`, `not-found.tsx`, `page.tsx`, `app/route.ts`, `assets/[asset]/route.ts`.
  - Tests that only exercise the dead screens: `tests/tv-interface.test.mjs`, `tv-secondary.test.mjs`, `tv-browse.test.mjs`, `tv-progressive.test.mjs`, `tv-title-focus.test.mjs`, `tv-region-navigation.test.mjs`, `tv-home-return.test.mjs`, and parts of `tv-title-preparation.test.mjs`. Read each before deleting; keep any test case that targets a live file.
- **If approved:** delete the dead files and tests; remove the `design` route; run `npm run build && npm test`; update `docs/tv/tv-interface.md` with one paragraph stating that the TV UI is the shared standalone client. Before deleting each file re-run `grep -rn "<basename>" app modules tests` to confirm.
- **Commit:** `Retire the unused React TV interface`.

### 4.4 OWNER DECISION — legacy local "profiles" subsystem

- **Finding:** `modules/accounts/client.ts` + `model.ts` + `app/settings/account-settings.tsx` implement localStorage profiles ("Manage Profiles") from before Supabase auth. Still wired: `app/acquisition-client.ts:117` sends `userId: getActiveAccount().id`, which the server ignores whenever Supabase is configured (`app/api/v1/acquisition/watch/route.ts:62`); `content-browser.tsx`, `browse-view.tsx` display it; `app/account/page.tsx:30` shows the panel only when `!auth.configured`.
- **Recommendation:** if unauthenticated local servers are no longer a supported mode, delete the subsystem (`modules/accounts/client.ts`, `model.ts` → keep `DEFAULT_ACCOUNT` shape as a plain `{ id, displayName, role }` type in `catalog-header.tsx` if needed), drop `userId` from `acquisitionBody`, and remove the `AccountSettings` panel from both pages. Otherwise leave as is and only do 4.2's export trimming.

---

## WP-5: Front-end duplication (`app/`)

### 5.1 `app/title-actions.tsx`: identical `watch()` in two components

- **Where:** lines 57-70 (`TitleActionsContent.watch`) and 188-200 (`EpisodeActionsContent.watch`); also the duplicated `onCancel` lambda `() => {launchPlayback?.cancel();setMessage('Playback preparation cancelled.');setFailure(null);}` at lines 58, 84, 189, 208.
- **Change:** add a hook in the same file:

```ts
function useWatchAction({ variant, preparationId, title, target, context, launchPlayback, setMessage, setFailure, failureMessage }: {...}) {
  const preparation = useTvTitlePreparation();
  const [watching, setWatching] = useState(false);
  const cancel = useCallback(() => { launchPlayback?.cancel(); setMessage("Playback preparation cancelled."); setFailure(null); }, [...]);
  const watch = useCallback(async (resume = true) => { /* body of the existing function, parameterised by target */ }, [...]);
  return { watch, cancel, watching, blocked: variant === "tv" && Boolean(preparation?.active && preparation.active !== preparationId) };
}
```

  Both components call it; `TitleActionsContent` passes `watchTarget`, `EpisodeActionsContent` passes `target`. Keep the two different fallback error strings ("Playback failed. Try again shortly." / "Episode playback failed.") as the `failureMessage` argument.
- **Verify:** `node --test tests/tv-title-preparation.test.mjs tests/watch-selection-flow.test.mjs tests/rendered-html.test.mjs` (there is no dedicated title-actions test; the rendered-html suite builds the app and exercises the title page, so run it last).
- **Commit:** `Share the watch action between title and episode controls`.

### 5.2 Duplicate `delay`/`wait` helper

- **Where:** `app/acquisition-client.ts:119-126` (`delay`) and `app/torbox-retry.ts:22-29` (`wait`) are identical abortable timers.
- **Change:** create `app/browser-timers.ts` exporting `abortableDelay(ms, signal?)`; import in both; delete the locals. (`app/browser-web-apis.ts` exists; if it is a better home, use it.)
- **Commit:** `Share the abortable delay helper`.

### 5.3 Native `<dialog>` open/close effect duplicated

- **Where:** `app/airlock-controls.tsx:45-50` and `app/playlists/dialog.tsx:7`. Both run `useEffect(() => { if (open && !el.open) el.showModal(); else if (!open && el.open) el.close(); }, [open])`.
- **Change:** export `useModalDialog(ref, open)` from `app/playlists/dialog.tsx` (or a new `app/use-modal-dialog.ts`) and use in both.
- **Commit:** `Share the modal dialog effect`.

### 5.4 Progress-key formatting is implemented five times

- **Where:** `app/playback-history.ts:62`, `app/series-playback.ts:9`, `modules/playback/bulk.ts:9`, `modules/playback/progress-record.ts:18`, `public/offline-core.js:47`, plus `public/resume-core.js:3` and `public/viewing-history-core.js:12` (which add `book:` keys).
- **Change:** `modules/playback/progress-record.ts` already owns the server-side rule; export `progressKey(mediaType, tvdbId, seasonNumber?, episodeNumber?)` from there and make `app/playback-history.ts:playbackKey`, `app/series-playback.ts`, and `modules/playback/bulk.ts` call it. Leave the `public/*.js` copies alone: they are plain-JS offline bundles loaded by the service worker and cannot import TS. Add a comment in `progress-record.ts` naming the three JS mirrors so a future change updates all of them.
- **Commit:** `Centralize progress key formatting`.

### 5.5 `app/watch/player.tsx` (743 lines, 31 lines over 300 chars)

This component is the most complex file in `app/`. Do not rewrite it. Make three mechanical extractions that reduce the hook count without changing behaviour:

- **5.5a** Lines 666-674 build `tvMenus` inline, including a very long "information" description. Move the description builder to `function deliveryInformation(sessionDelivery, compatibleDelivery, activeAssetId, playingSize): string` below the component (pure function of its inputs). Same for the quality/audio option mappers.
- **5.5b** Lines 418-429 (heartbeat) and 324-336 (renewal timers) are self-contained effects that only read `sessionDelivery?.id`, `video`, and `refreshDirect`. Move each into a custom hook in a new `app/watch/session-effects.ts`: `useSessionHeartbeat(video, sessionId)` and `useDeliveryRenewal(sessionDelivery, renewalRevision, renewalRetry, refreshDirect, setSessionDelivery)`.
- **5.5c** Lines 568-588 (subtitle fetch) → `useEnglishSubtitles(context, { torrentId, fileId, assetId, delivery, pending })` returning `subtitle` state; move the provider-label mapping (line 584) into a small `subtitleProviderLabel(headers)` function.
- Do **not** touch `openSession` (146-226) or the delivery attachment effect (350-414) in this pass; they are the recovery state machine and are covered by `tests/player-version-switch.test.mjs`, `sdr-recovery.test.mjs`, `legacy-playback-web-apis.test.mjs`.
- **Verify:** `node --test tests/player*.test.mjs tests/sdr-recovery.test.mjs tests/legacy-playback-web-apis.test.mjs tests/rendered-html.test.mjs`.
- **Commit:** `Extract player side effects into hooks`.

---

## WP-6: Media worker (`services/media-worker.mjs`, 816 lines) and scripts

### 6.1 Split the HTTP router from handlers

- **Where:** lines 109-165 are a 50-branch if-chain router. Handlers follow. The file also defines a second generation of helpers (`json`, `body`, `fileStat`, `size`, `safeSource`, `privateHost`, `parseRange`, `mediaType`) that overlap with `services/media-router.mjs` (`readJsonBody`) and `modules/network/private-host.ts`.
- **Change:**
  - Replace the if-chain with a route table: `const routes = [ { method: "POST", pattern: /^\/v1\/background\/wake$/, handler: wake }, ... ]` and one loop. Keep ordering identical (first match wins). Put the table and loop in `services/media-router.mjs` next to `authenticateWorkerRequest`.
  - `body(request)` (line 798) and `readJsonBody` (media-router) do the same thing with different limits (64 KiB vs parameter). Delete `body` and call `readJsonBody(request, 65_536)`.
  - `privateHost` (line 800) duplicates the rule in `modules/network/private-host.ts` (`isPrivateDestinationHost`). The worker is plain Node and cannot import `.ts`; move the shared regex into `services/private-host.mjs` and have the TS module import from it (TS can import `.mjs` with `allowJs`). Verify `tests/network-connections.test.mjs` and `tests/stream-guard*.test.mjs` still pass.
  - Move the HLS/segment-encoder block (lines 530-764: `streamLocalHls` … `cleanPlaybackCache`) into `services/compatible-hls.mjs` exporting the handlers and `reapPlayback`, taking `{ sessions, playbackRoot, ffmpegCommand, probeFile, MAX_TRANSCODES, TRANSCODE_PRESET, SEGMENT_WAIT_MS, PLAYBACK_IDLE_MS }` via an init function. Move import/verify/discover (243-437) into `services/library-import.mjs` the same way. `media-worker.mjs` keeps bootstrap, pollers, mDNS and the router (target ≈ 250 lines).
- **Verify:** `node --test tests/media-worker-*.test.mjs tests/library-*.test.mjs tests/compatible-*.test.mjs` (list with `ls tests | grep -iE "media-worker|library|hls|transcode"`), then full `npm test`.
- **Commit:** `Split the media worker into router, import and HLS modules`.

### 6.2 Seed scripts share a CLI skeleton

- **Where:** `scripts/seed-cloud-sources.mjs:19-25` and `scripts/seed-source-catalog.mjs:16-23` duplicate argument parsing (`--database PATH [--apply]`), the "refuse to overwrite" check, and the `main().catch` footer.
- **Change:** create `scripts/lib/seed-cli.mjs` exporting `parseSeedArguments(argv, usage)` and `runMain(main, failureMessage)`. Use in both. Also replace the dynamic `await import("../modules/media-items/cloud-catalog.ts")` in `seed-source-catalog.mjs:33` with the static import already at the top of the file.
- **Commit:** `Share the seed script CLI helpers`.

### 6.3 Offline bundles share an outbox flush loop

- **Where:** `public/viewing-history-core.js:52-67` and `public/watch-time-core.js:23-38` implement the same "snapshot → POST in batches of 10 → remove acknowledged keys" loop with a `running` map.
- **Change:** create `public/outbox-core.js` exporting `createOutboxFlusher({ pending, endpoint })` returning `flush(owner)`; both files import it with a relative `./outbox-core.js` specifier (the other `public/*-core.js` files already import each other that way). Add `"/outbox-core.js"` to the `ASSETS` precache array at `public/offline-sw.js:3`. `proxy.ts:17` lists only `offline-*.js` as unauthenticated assets and the `*-core.js` bundles are not in it today, so leave `proxy.ts` alone unless a test shows the service worker fetching the new file unauthenticated.
- **Verify:** `node --test tests/offline-modules.test.mjs tests/offline-player.test.mjs tests/watch-time-client.test.mjs tests/watch-time.test.mjs tests/viewing-history-client.test.mjs tests/viewing-history.test.mjs`.
- **Commit:** `Share the offline outbox flusher`.

### 6.4 `modules/accounts/request-origin.ts`: `forwardedOrigin`/`hostOrigin` are the same function

- Lines 22-27 and 29-34 differ only in the header name. Replace with `function headerOrigin(request, header: "x-forwarded-host" | "host")` and two one-line wrappers (or inline the two calls in `trustedRequestOrigins`/`publicRequestOrigin`).
- **Commit:** `Fold duplicate origin readers`.

---

## WP-7: Consistency and hygiene (low risk, mechanical)

### 7.1 `cache-control` header spelling

- `"cache-control":"private, no-store"` (no space) appears 11× and `"cache-control": "no-store"` 50× in `app/api`. After WP-1 most are gone; sweep the remainder with the `NO_STORE` constant. No behaviour change intended; `no-store` → `private, no-store` is acceptable on authenticated routes but **do not** change public endpoints (`/api/v1/system/ping`, `/api/v1/auth/config`, `/api/v1/capabilities`, playlists `public/**`).

### 7.2 Import style inside `modules/`

- 463 relative imports with `.ts` extension, 521 without; 18 files mix both styles in the same file. Pick the extension-less form (matches `app/` and the `@/` alias) **only in the 18 mixed files**, so no file is internally inconsistent. Find them with:
  `for f in $(git ls-files 'modules/**/*.ts'); do a=$(grep -cE 'from "\.\.?/[^"]+\.ts"' $f); b=$(grep -E 'from "\.\.?/[^"]+"' $f | grep -vcE '\.(ts|css|json|js)"'); [ $a -gt 0 ] && [ $b -gt 0 ] && echo $f; done`
- **Commit:** `Make relative import style consistent within files`.

### 7.3 `new Date().toISOString()` for row timestamps (130 occurrences)

- Where a store function writes several rows in one operation (e.g. `modules/acquisition/service.ts:persistLocalAsset`, `modules/indexers/store.ts:saveIndexerConfiguration`, `modules/settings/server-configuration.ts:writeServerConfiguration`), one `const now = ...` already exists; leave those. Only fix call sites that compute the timestamp twice in one statement (`service.ts:477` computes it twice for one UPDATE). Grep `toISOString().*toISOString()` on single lines.

### 7.4 Empty `catch {}` without a comment

- 56 `catch { ... }` blocks swallow errors; most carry a `/* reason */` comment (house convention). Add the comment to the ones that do not: `grep -rnE "catch \{ *\}|catch \{ *return[^/]*\}$" app modules --include=*.ts --include=*.tsx`. No logic change.

### 7.5 `tsconfig.json` leftovers

- `include` lists `.next/types/**/*.ts` and `.next/dev/types/**/*.ts`; `next-env.d.ts` references Next types. vinext still consumes `next.config.ts` and `next-env.d.ts`, so keep those, but remove the two `.next/` include globs (the folder never exists under vinext). Verify with `npx tsc --noEmit`.

### 7.6 Documentation index

- `docs/` holds 60 files, many dated investigation logs (retention r23/r24 rollouts, usage snapshots, cleanup audits). Add `docs/README.md` with three sections: **Operate** (manual-cloud-releases, cloud-deployment, cloud-maintenance, server-handoff, lg-webos-app, samsung-tizen-app, playback-debugging), **Design** (tv-interface, streaming-profiles, torbox-direct-connect, torbox-cache-priority, movie-discovery, search-optimization, data-retention-and-viewing-history, offline-player), **History** (everything dated or named `*-plan.md`, `*-review*.md`, `*-audit*.md`, `*.sql`). One line per doc. Do not move or delete docs.
- **Commit:** `Add a docs index`.

---

## Appendix A: unused exported types (from knip)

Remove `export` (or delete if also unused internally). Skip any imported by `tests/`.

```
app/catalog-card.tsx: CardItem
app/catalog-search-client.ts: CatalogSearchState
app/library-status.tsx: StatusEntry
app/navigation-feedback-model.ts: LinkClick, LinkInfo
app/settings/diagnostics-model.ts: DiagnosticEntry
app/tv/browse-focus.ts: BrowsePosition
app/tv/interface-shell.tsx: TvCardItem
app/tv/navigation.ts: DisplayMode
app/tv/progressive-focus.ts: ProgressiveFocus
app/tv/region-navigation.ts: RegionItem
app/viewing-history-client.ts: ViewingTracker
app/watch/playback-start.ts: PlaybackStartResult
app/watchlist-button.tsx: WatchlistButtonItem
modules/accounts/enrollment-config.ts: EnrollmentConfiguration
modules/accounts/supabase-server.ts: NoviUser   <- KEEP; WP-1 access.ts imports it
modules/accounts/tv-pairing-exchange.ts: ExchangeRecord, ExchangeStore, PairingGrant
modules/accounts/tv-pairing-http.ts: PairingHttpDependencies
modules/accounts/tv-pairing.ts: PairingOperation
modules/acquisition/cloud-queue.ts: QueueKind, QueueRecord
modules/acquisition/queue.ts: QueueRow
modules/acquisition/release-selection.ts: ReleaseSelectionInput
modules/acquisition/season-files.ts: PackFile, EpisodeNumberMap
modules/acquisition/torbox-file-references.ts: TorBoxFileReference, TorBoxFileReferenceRow
modules/acquisition/version-store.ts: SavedVersion
modules/audiobooks/acquisition.ts: AudiobookRequest
modules/audiobooks/matching.ts: AudiobookFileLike, AudiobookDownloadLike, AudiobookReleaseLike
modules/audiobooks/metadata.ts: AuthorDetail
modules/deployment/profile.ts: DeploymentMode
modules/devices/registration.ts: DeviceRegistrationInput
modules/devices/types.ts: ProfileCondition
modules/discovery/household.ts: HouseholdPlays
modules/discovery/movie-related.ts: RelatedMovieProvider
modules/discovery/recommend.ts: WatchedTitle, GenreTaste, TasteProfile
modules/discovery/search-rank.ts: RankOptions
modules/discovery/trending.ts: HeatOptions, TrendingOptions
modules/events/cloud-store.ts: ClaimedEvent
modules/indexers/audiobookbay.ts: AudiobookBaySearchRow
modules/indexers/store.ts: IndexerConfigurationInput
modules/library/discovery.ts: LocalDiscoveryInput, DiscoveredLocalAsset
modules/library/layout.ts: LayoutRecord
modules/library/retention.ts: RetentionPolicy
modules/library/settings.ts: LibrarySettings
modules/media-items/backfill.ts: BackfillResult
modules/media-sources/cloud-store.ts: SourcePatch
modules/media-sources/repository.ts: MediaSourceRepository
modules/media-sources/types.ts: PublicMediaSourceDto
modules/network/client-context.ts: ClientNetworkContext
modules/observability/activity-repository.ts: ActivityFilters
modules/playback/bulk.ts: BulkContext, BulkExisting
modules/playback/capabilities.ts: DeviceProfile
modules/playback/resume-policy.ts: ResumePreference
modules/playback/session-types.ts: PublicPlaybackSessionDto
modules/playback/settings.ts: PlaybackArchitectureSettings
modules/playback/transcode-repository.ts: TranscodeState
modules/playback/watch-time.ts: WatchContribution
modules/playlists/starter-series-collections.ts: StarterSeriesCollection
modules/profiles/search-profiles.ts: ProfileAssignment
modules/retention/execution.ts: ExecutableRetentionCategory, RetentionExecutionResult
modules/retention/preview.ts: RetentionCategory
modules/settings/runtime-configuration.ts: RuntimeSettingGroup, RuntimeSettingDefinition, SanitizedRuntimeSetting
modules/settings/server-configuration.ts: ConfigurationRecord
modules/subtitles/config.ts: SubtitleConfiguration
modules/subtitles/selection.ts: SubtitleMatchInput, SubDlFile
modules/tasks/repository.ts: StoredTaskDefinition
modules/tasks/types.ts: TaskRunStatus, TaskRun, PublicTaskRunDto
modules/tasks/worker.ts: TaskExecutor
modules/torbox/config.ts: TorBoxConfiguration
modules/torbox/playback-settings.ts: TorBoxPlaybackSettings
modules/tvdb/config.ts: TvdbConfiguration
```

## Appendix B: how the scans were produced (re-run after each WP)

```bash
# dead code (needs a temporary knip.json; delete it afterwards)
npx --yes knip@5 --no-progress --reporter compact --config knip.json
# duplicates
npx --yes jscpd@4 --min-tokens 60 --min-lines 6 --format "typescript,tsx,javascript" \
  --ignore "**/node_modules/**,**/dist*/**,**/tests/**,**/.vinext/**,**/*.d.ts" \
  app modules services scripts public installer worker build
# lint and types
npx eslint . && npx tsc --noEmit
```

knip entry set used: `app/**/{page,layout,loading,error,not-found}.tsx`, `app/**/route.ts`, `worker/index.ts`, `proxy.ts`, `vite.config.ts`, `next.config.ts`, `scripts/*.mjs`, `services/*.mjs`, `installer/**/*.{js,mjs}`, `public/*.js`, `tests/*.mjs`, `build/*.ts`, `tools/curation-desktop/frontend/app.tsx`.

## Appendix C: priority summary

| WP | Impact | Risk if skipped | Effort | Do first? |
|---|---|---|---|---|
| 0 Tooling | high (lint unusable, build junk, dead scaffold) | medium | low | yes |
| 1 Route helpers | high (73 duplicated helpers, inconsistent headers) | medium | medium | yes |
| 2 Acquisition service | high (hardest file to change safely) | high | medium-high | after 1 |
| 4 Dead code | medium | low | low | any time |
| 3 Provider clients | medium | medium | low | any time |
| 5 Front-end dupes | medium | low | low-medium | any time |
| 6 Worker/scripts | medium | medium | medium | after 0 |
| 7 Consistency | low | low | low | last |
