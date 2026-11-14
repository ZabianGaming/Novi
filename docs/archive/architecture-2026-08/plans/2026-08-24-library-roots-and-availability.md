# Library Roots and Availability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an admin choose a base directory per media type, store every episode of a season pack as its own asset, and show downloaded state plus quality on the title page.

**Architecture:** Paths are always recomputed from the current base plus the stored relative path; the previous location is never consulted. The worker learns the current bases from the tick response, so no existing worker endpoint changes shape. A season acquisition creates one worker job per episode, reusing the worker's one-job-one-file contract.

**Tech Stack:** Next.js App Router on Cloudflare Workers (vinext), D1 via `getRuntimeBindings().DB`, Drizzle mirror in `db/schema.ts`, Node 22.13+ loopback media worker, `node --test` with `.mjs` test files.

**Spec:** `docs/archive/architecture-2026-08/specs/2026-08-24-library-roots-and-availability-design.md`

## Global Constraints

- Node `>=22.13.0`. Tests are `node --test` `.mjs` files under `tests/`, run by `npm test` (which builds first).
- A `.ts` module imported by a test must use erasable-only TypeScript: no `enum`, no constructor parameter properties. Classes carry `status`/`code` as fields assigned in the constructor body, as `LayoutError` and `RetentionError` already do.
- A `.ts` module imported by a test must also use **explicit `.ts` extensions** on its own relative imports, because Node's ESM resolver does not guess extensions. `tsconfig.json` already sets `allowImportingTsExtensions`. Modules never imported by a test keep the extensionless style used everywhere else.
- Schema changes go in **both** `modules/persistence.ts` and `db/schema.ts`. New columns on existing tables use the defensive `ALTER TABLE … ADD COLUMN` loop already present in `ensureNoviSchema`, wrapped in try/catch. Never write a destructive migration.
- New API routes return RFC7807 problem documents through a local `problem(status, code, detail)` helper, matching every existing route under `app/api/v1/`.
- Any route the media worker calls without a user session must be listed in `PUBLIC_PATHS` in `proxy.ts` and must authenticate itself. Forgetting this silently disables the feature.
- Repository style is dense single-line functions. Match the surrounding file.
- Run `npm test` and `npm run lint` before every commit. Lint must report **0 errors**; 4 pre-existing warnings are expected.
- The working tree carries unrelated uncommitted changes. Stage only the files each task names; never `git add -A`.

---

### Task 1: Quality labels

**Files:**
- Create: `modules/library/quality.ts`
- Test: `tests/quality-label.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `interface QualityStream { codecType: string; codecName: string | null; width: number | null; height: number | null; channels: number | null }`
  - `interface QualitySummary { resolution?: string; videoCodec?: string; audio?: string; sizeBytes?: number; container?: string; durationSeconds?: number }`
  - `describeQuality(streams: QualityStream[], file: { size?: number | null } | null, asset: { container?: string | null; duration?: number | null } | null): QualitySummary`
  - `resolutionLabel(height: number | null | undefined): string | undefined`
  - `codecLabel(name: string | null | undefined): string | undefined`
  - `audioLabel(channels: number | null | undefined): string | undefined`

- [ ] **Step 1: Write the failing test**

Create `tests/quality-label.test.mjs`:

```javascript
import assert from "node:assert/strict";
import { test } from "node:test";
import { audioLabel, codecLabel, describeQuality, resolutionLabel } from "../modules/library/quality.ts";

test("heights map to the labels people actually recognize", () => {
  assert.equal(resolutionLabel(2160), "2160p");
  assert.equal(resolutionLabel(1440), "1440p");
  assert.equal(resolutionLabel(1080), "1080p");
  assert.equal(resolutionLabel(720), "720p");
  assert.equal(resolutionLabel(576), "576p");
  assert.equal(resolutionLabel(480), "480p");
});

test("a slightly-off height snaps to the nearest standard label", () => {
  assert.equal(resolutionLabel(1076), "1080p");
  assert.equal(resolutionLabel(2076), "2160p");
  assert.equal(resolutionLabel(816), "720p");
});

test("an unrecognizable height is reported honestly rather than rounded away", () => {
  assert.equal(resolutionLabel(240), "240p");
  assert.equal(resolutionLabel(null), undefined);
  assert.equal(resolutionLabel(undefined), undefined);
  assert.equal(resolutionLabel(0), undefined);
});

test("codec names are shown the way a viewer would say them", () => {
  assert.equal(codecLabel("h264"), "H.264");
  assert.equal(codecLabel("hevc"), "HEVC");
  assert.equal(codecLabel("h265"), "HEVC");
  assert.equal(codecLabel("av1"), "AV1");
  assert.equal(codecLabel("vp9"), "VP9");
  assert.equal(codecLabel("mpeg4"), "MPEG4");
  assert.equal(codecLabel(null), undefined);
  assert.equal(codecLabel(""), undefined);
});

test("channel counts become familiar layouts", () => {
  assert.equal(audioLabel(1), "Mono");
  assert.equal(audioLabel(2), "Stereo");
  assert.equal(audioLabel(6), "5.1");
  assert.equal(audioLabel(8), "7.1");
  assert.equal(audioLabel(3), "3ch");
  assert.equal(audioLabel(null), undefined);
  assert.equal(audioLabel(0), undefined);
});

test("a full probe becomes a complete summary", () => {
  const streams = [
    { codecType: "video", codecName: "h264", width: 1920, height: 1080, channels: null },
    { codecType: "audio", codecName: "eac3", width: null, height: null, channels: 6 },
  ];
  const summary = describeQuality(streams, { size: 4509715660 }, { container: "matroska", duration: 2712 });
  assert.deepEqual(summary, { resolution: "1080p", videoCodec: "H.264", audio: "5.1", sizeBytes: 4509715660, container: "matroska", durationSeconds: 2712 });
});

test("missing probe data is omitted, never guessed", () => {
  assert.deepEqual(describeQuality([], null, null), {});
  const audioOnly = describeQuality([{ codecType: "audio", codecName: "aac", width: null, height: null, channels: 2 }], null, null);
  assert.deepEqual(audioOnly, { audio: "Stereo" });
});

test("the first video stream wins when a file carries cover art as a second one", () => {
  const streams = [
    { codecType: "video", codecName: "hevc", width: 3840, height: 2160, channels: null },
    { codecType: "video", codecName: "mjpeg", width: 600, height: 900, channels: null },
  ];
  const summary = describeQuality(streams, null, null);
  assert.equal(summary.resolution, "2160p");
  assert.equal(summary.videoCodec, "HEVC");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/quality-label.test.mjs`

Expected: FAIL, cannot find module `../modules/library/quality.ts`.

- [ ] **Step 3: Write minimal implementation**

Create `modules/library/quality.ts`:

```typescript
export interface QualityStream { codecType: string; codecName: string | null; width: number | null; height: number | null; channels: number | null }
export interface QualitySummary { resolution?: string; videoCodec?: string; audio?: string; sizeBytes?: number; container?: string; durationSeconds?: number }

const STANDARD_HEIGHTS = [2160, 1440, 1080, 720, 576, 480];
const CODEC_NAMES: Record<string, string> = { h264: "H.264", avc: "H.264", avc1: "H.264", hevc: "HEVC", h265: "HEVC", av1: "AV1", vp9: "VP9", vp8: "VP8" };
const AUDIO_LAYOUTS: Record<number, string> = { 1: "Mono", 2: "Stereo", 6: "5.1", 8: "7.1" };

/** Snap to the nearest standard height so a 1076-line encode still reads as 1080p. */
export function resolutionLabel(height: number | null | undefined) {
  if (typeof height !== "number" || !Number.isFinite(height) || height <= 0) return undefined;
  const nearest = STANDARD_HEIGHTS.find((standard) => Math.abs(standard - height) <= standard * 0.06);
  return `${nearest ?? Math.round(height)}p`;
}

export function codecLabel(name: string | null | undefined) {
  if (typeof name !== "string" || !name.trim()) return undefined;
  const key = name.trim().toLowerCase();
  return CODEC_NAMES[key] ?? key.toUpperCase();
}

export function audioLabel(channels: number | null | undefined) {
  if (typeof channels !== "number" || !Number.isFinite(channels) || channels <= 0) return undefined;
  return AUDIO_LAYOUTS[channels] ?? `${channels}ch`;
}

/** Summarize one stored file for display. Missing probe data is omitted, never invented. */
export function describeQuality(streams: QualityStream[], file: { size?: number | null } | null, asset: { container?: string | null; duration?: number | null } | null): QualitySummary {
  const video = streams.find((stream) => stream.codecType === "video");
  const audio = streams.find((stream) => stream.codecType === "audio");
  const summary: QualitySummary = {};
  const resolution = resolutionLabel(video?.height); if (resolution) summary.resolution = resolution;
  const codec = codecLabel(video?.codecName); if (codec) summary.videoCodec = codec;
  const layout = audioLabel(audio?.channels); if (layout) summary.audio = layout;
  if (typeof file?.size === "number" && file.size > 0) summary.sizeBytes = file.size;
  if (typeof asset?.container === "string" && asset.container) summary.container = asset.container;
  if (typeof asset?.duration === "number" && asset.duration > 0) summary.durationSeconds = asset.duration;
  return summary;
}
```

Note on the snapping tolerance: 6% keeps 1076 and 2076 in range while leaving 816 closer to 720 than to 1080 (816 is within 6% of 720? 720 * 0.06 = 43.2, so no). Verify against the test and adjust the tolerance until every assertion in Step 1 passes **without** weakening the "unrecognizable height is reported honestly" test. If 816 cannot map to 720p under a percentage rule, change the rule to "nearest standard within 15% of that standard, otherwise the raw height" and re-run.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/quality-label.test.mjs`

Expected: PASS, 7 tests.

- [ ] **Step 5: Commit**

```bash
git add modules/library/quality.ts tests/quality-label.test.mjs
git commit -m "feat: describe stored media quality for display"
```

---

### Task 2: Base directory validation in the worker

**Files:**
- Create: `services/library-roots.mjs`
- Modify: `services/media-worker.mjs` (add `POST /v1/roots/validate`, apply roots from the tick, tick once at startup)
- Modify: `modules/library/client.ts` (add `validateBase`)
- Test: `tests/library-roots.test.mjs`

**Interfaces:**
- Consumes: `safeRelativePath` from `services/library-path.mjs`.
- Produces:
  - `inspectBase(base, fs): Promise<{ base, absolute, exists, writable, allowed, detail }>` in `services/library-roots.mjs`
  - `isSystemPath(base): boolean`
  - `POST /v1/roots/validate` on the worker
  - `LocalLibraryClient.validateBase(base: string)`

- [ ] **Step 1: Write the failing test**

Create `tests/library-roots.test.mjs`:

```javascript
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectBase, isSystemPath } from "../services/library-roots.mjs";

test("system directories are never acceptable as a library base", () => {
  for (const path of ["/", "/etc", "/usr", "/bin", "/sbin", "/var", "/boot", "/dev", "/proc", "/sys", "/System", "/Library", "/Applications"]) {
    assert.equal(isSystemPath(path), true, `${path} should be refused`);
  }
});

test("a subdirectory of a system directory is still refused", () => {
  assert.equal(isSystemPath("/etc/novi"), true);
  assert.equal(isSystemPath("/usr/local/media"), true);
});

test("an ordinary media path is not a system path", () => {
  assert.equal(isSystemPath("/mnt/media"), false);
  assert.equal(isSystemPath("/Volumes/Big Disk/media"), false);
  assert.equal(isSystemPath("/home/matt/media"), false);
});

test("a real writable directory is accepted", async () => {
  const base = await mkdtemp(join(tmpdir(), "novi-base-"));
  try {
    const verdict = await inspectBase(base);
    assert.equal(verdict.absolute, true);
    assert.equal(verdict.exists, true);
    assert.equal(verdict.writable, true);
    assert.equal(verdict.allowed, true);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test("a directory that does not exist is refused rather than created", async () => {
  const base = await mkdtemp(join(tmpdir(), "novi-base-"));
  try {
    const verdict = await inspectBase(join(base, "not-here"));
    assert.equal(verdict.exists, false);
    assert.equal(verdict.allowed, false);
    assert.match(verdict.detail, /does not exist/i);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test("a file is not a directory and is refused", async () => {
  const base = await mkdtemp(join(tmpdir(), "novi-base-"));
  const target = join(base, "a-file.txt");
  await writeFile(target, "not a directory");
  try {
    const verdict = await inspectBase(target);
    assert.equal(verdict.allowed, false);
    assert.match(verdict.detail, /directory/i);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test("a relative path is refused", async () => {
  const verdict = await inspectBase("media/library");
  assert.equal(verdict.absolute, false);
  assert.equal(verdict.allowed, false);
  assert.match(verdict.detail, /absolute/i);
});

test("an empty base is allowed and means the worker default", async () => {
  const verdict = await inspectBase("");
  assert.equal(verdict.allowed, true);
  assert.match(verdict.detail, /default/i);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/library-roots.test.mjs`

Expected: FAIL, cannot find module `../services/library-roots.mjs`.

- [ ] **Step 3: Write minimal implementation**

Create `services/library-roots.mjs`:

```javascript
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { isAbsolute, resolve, sep } from "node:path";

const SYSTEM_PATHS = ["/", "/etc", "/usr", "/bin", "/sbin", "/var", "/boot", "/dev", "/proc", "/sys", "/System", "/Library", "/Applications", "/Windows"];

/** Refuse the operating system's own directories, and anything inside them. */
export function isSystemPath(base) {
  if (typeof base !== "string" || !base.trim()) return false;
  const target = resolve(base);
  if (/^[A-Za-z]:[\\/]?$/.test(base.trim())) return true;
  return SYSTEM_PATHS.some((system) => target === system || target === resolve(system) || target.startsWith(resolve(system) + sep));
}

/**
 * Judge one admin-supplied base. Requiring the directory to already exist is
 * deliberate: a typo then fails loudly instead of quietly creating /mnt/tpyo.
 */
export async function inspectBase(base) {
  const value = typeof base === "string" ? base.trim() : "";
  if (!value) return { base: "", absolute: true, exists: true, writable: true, allowed: true, detail: "Uses the media worker's default library root." };
  if (!isAbsolute(value)) return { base: value, absolute: false, exists: false, writable: false, allowed: false, detail: "The base path must be absolute." };
  if (isSystemPath(value)) return { base: value, absolute: true, exists: false, writable: false, allowed: false, detail: "That is a system directory and cannot hold the library." };
  let information = null;
  try { information = await stat(value); } catch { return { base: value, absolute: true, exists: false, writable: false, allowed: false, detail: "That directory does not exist. Create it first." }; }
  if (!information.isDirectory()) return { base: value, absolute: true, exists: true, writable: false, allowed: false, detail: "That path is not a directory." };
  try { await access(value, constants.W_OK); } catch { return { base: value, absolute: true, exists: true, writable: false, allowed: false, detail: "That directory is not writable by the media worker." }; }
  return { base: value, absolute: true, exists: true, writable: true, allowed: true, detail: "Ready." };
}
```

In `services/media-worker.mjs`:

- Import `inspectBase` from `./library-roots.mjs`.
- Add a mutable roots map near the other module state, defaulting to the env root for every type:

```javascript
// Filled from each tick response. Until the first tick lands, and for any type
// with no configured base, the worker's own root is the answer.
const roots = { movie: "", series: "", audiobook: "" };
function rootFor(mediaType) { const base = roots[mediaType]; return base && !isSystemPath(base) ? base : root; }
```

Import `isSystemPath` alongside `inspectBase`.

- Add the validation route beside the other routes in the request handler:

```javascript
if (request.method === "POST" && url.pathname === "/v1/roots/validate") return json(response, 200, await inspectBase((await body(request)).base));
```

- In `tick()`, apply the roots the response carries, then discard the rest:

```javascript
const payload = await response.json().catch(() => ({}));
if (payload && typeof payload.roots === "object" && payload.roots) {
  for (const mediaType of ["movie", "series", "audiobook"]) {
    if (typeof payload.roots[mediaType] === "string") roots[mediaType] = payload.roots[mediaType];
  }
}
```

Replace the existing `else await response.arrayBuffer();` with this parse so the body is still consumed.

- Fire one tick immediately at startup so roots are current before the first request rather than up to 15 seconds later. Directly after `acquisitionTimer.unref();`:

```javascript
void tick();
```

- Replace every `join(root, …)` used for **library media** with `join(rootFor(mediaType), …)`. Specifically in `createImport`, use `safeRelativePath(relativePath, rootFor(mediaType))`, and in `loadJob` use `safeRelativePath(job.relativePath, rootFor(job.mediaType))`. Leave `staging`, `jobsRoot`, and `playbackRoot` on the worker's own `root`: they are working directories, not library content, and must not move when an admin changes a base.
- `pruneEmptyParents` currently stops at `root`. Change its guard to take the base it must stop at: `pruneEmptyParents(dirname(job.target), rootFor(job.mediaType))`, and inside compare against that argument instead of the module `root`.

In `modules/library/client.ts`, add:

```typescript
/** Ask the worker to judge a base path; only the worker can see the filesystem. */
async validateBase(base: string) { return this.json<{ base: string; absolute: boolean; exists: boolean; writable: boolean; allowed: boolean; detail: string }>("/v1/roots/validate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ base }) }); }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/library-roots.test.mjs`

Expected: PASS, 8 tests.

Run: `node --check services/media-worker.mjs` — expected: no output.

Run: `npm test` — expected: PASS, including the existing `tests/media-worker-tick.test.mjs` and `tests/media-worker-playback.test.mjs`.

- [ ] **Step 5: Commit**

```bash
git add services/library-roots.mjs services/media-worker.mjs modules/library/client.ts tests/library-roots.test.mjs
git commit -m "feat: validate and apply per-media-type library base paths"
```

---

### Task 3: Bases in the layout settings and UI

**Files:**
- Modify: `modules/library/layout.ts` (add `base` to `LayoutRule`, validate it)
- Modify: `modules/library/settings.ts` (no signature change; bases ride inside the layout)
- Modify: `app/api/v1/library/layout/route.ts` (validate bases through the worker on save)
- Modify: `app/api/v1/acquisition/tick/route.ts` (return `roots`)
- Modify: `app/settings/library-settings.tsx` (base input plus live verdict)
- Test: `tests/library-layout.test.mjs`, `tests/library-settings.test.mjs`

**Interfaces:**
- Consumes: `inspectBase` via `LocalLibraryClient.validateBase` (Task 2).
- Produces: `LayoutRule` gains `base: string`; `DEFAULT_LIBRARY_LAYOUT` sets `base: ""` for all three; the tick response gains `roots: Record<LibraryMediaType, string>`.

- [ ] **Step 1: Write the failing test**

Append to `tests/library-layout.test.mjs`:

```javascript
test("a layout rule carries a base and the defaults leave it empty", () => {
  assert.equal(DEFAULT_LIBRARY_LAYOUT.movie.base, "");
  assert.equal(DEFAULT_LIBRARY_LAYOUT.series.base, "");
  assert.equal(DEFAULT_LIBRARY_LAYOUT.audiobook.base, "");
});

test("a base survives validation unchanged and is trimmed", () => {
  const layout = validateLayout({ ...DEFAULT_LIBRARY_LAYOUT, movie: { base: "  /mnt/media/films  ", folder: "movies", template: "{Title}/{Title}{ext}" } });
  assert.equal(layout.movie.base, "/mnt/media/films");
});

test("a base never leaks into the rendered path, which stays relative", () => {
  const layout = { ...DEFAULT_LIBRARY_LAYOUT, movie: { base: "/mnt/media/films", folder: "movies", template: "{Title}{ext}" } };
  const path = renderLibraryPath(layout, movie);
  assert.equal(path, "movies/Dune.mkv");
  assert.ok(!path.startsWith("/"));
});

test("a relative base is refused at save time", () => {
  assert.throws(() => validateLayout({ ...DEFAULT_LIBRARY_LAYOUT, movie: { base: "media/films", folder: "movies", template: "{Title}{ext}" } }), LayoutError);
});
```

Append to `tests/library-settings.test.mjs`:

```javascript
test("a stored layout without bases still parses, defaulting them to empty", () => {
  const legacy = { movie: { folder: "movies", template: "{Title}/{Title}{ext}" }, series: { folder: "tv", template: "{Title}/{Title}{ext}" }, audiobook: { folder: "audiobooks", template: "{Title}/{Title}{ext}" } };
  const settings = parseLibrarySettings({ library_layout: JSON.stringify(legacy) });
  assert.equal(settings.layout.movie.base, "");
  assert.equal(settings.layout.movie.folder, "movies");
});
```

That last test is the important one: a database written by the previous release has no `base` field, and must upgrade silently rather than falling back to the whole default layout.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/library-layout.test.mjs tests/library-settings.test.mjs`

Expected: FAIL on the base assertions.

- [ ] **Step 3: Write minimal implementation**

In `modules/library/layout.ts`:

- `export interface LayoutRule { base: string; folder: string; template: string }`
- Add `base: ""` to all three entries of `DEFAULT_LIBRARY_LAYOUT`.
- In `validateLayout`, read and check the base **before** folder and template:

```typescript
const base = typeof rule.base === "string" ? rule.base.trim() : "";
if (base && !base.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(base)) throw new LayoutError(`The ${mediaType} base path must be absolute, or empty to use the server default.`);
```

and store `layout[mediaType] = { base, folder, template };`.

A missing `base` therefore becomes `""`, which is exactly the legacy-upgrade behavior the settings test requires. `renderLibraryPath` is **not** changed: it never reads `base`, so rendered paths stay relative.

In `app/api/v1/library/layout/route.ts`, validate bases through the worker before saving:

```typescript
const requested = value && typeof value === "object" ? (value as Record<string, unknown>).layout : null;
const layout = validateLayout(requested);
for (const mediaType of ["movie", "series", "audiobook"] as const) {
  const base = layout[mediaType].base;
  if (!base) continue;
  let verdict;
  try { verdict = await new LocalLibraryClient().validateBase(base); }
  catch { return problem(503, "media_worker_unavailable", "The media worker is unavailable, so base paths cannot be checked."); }
  if (!verdict.allowed) return problem(422, "invalid_library_base", `${mediaType}: ${verdict.detail}`);
}
```

then pass the already-validated document to `saveLibrarySettings`. Import `LocalLibraryClient`.

In `app/api/v1/acquisition/tick/route.ts`, include the current bases in the response so the worker can apply them:

```typescript
const { layout } = await getLibrarySettings();
const roots = { movie: layout.movie.base, series: layout.series.base, audiobook: layout.audiobook.base };
return Response.json({ ...(await run), roots }, { headers: { "cache-control": "no-store" } });
```

Keep the single-flight behavior: the `skipped` response must also carry `roots`, because a skipped tick is still the worker's only channel for learning them.

In `app/settings/library-settings.tsx`:

- Add a **Base path** input above Folder for each media type, with placeholder `Server default`.
- Validate on blur by calling a new `GET /api/v1/library/layout/base?path=…`… **no** — do not add a route. Instead validate on save only, and render the returned 422 detail. Rationale: one validation path, in the place that matters, with no extra endpoint. Show the note `Leave blank to use the server's default library folder. The directory must already exist.` under the input.
- Update the preview line to show the full path when a base is set: `` `${base || "<server default>"}/${renderLibraryPath(layout, SAMPLES[index])}` ``.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/library-layout.test.mjs tests/library-settings.test.mjs`

Expected: PASS, 17 and 6 tests.

Run: `npm test` and `npm run lint` — expected: PASS, 0 lint errors.

- [ ] **Step 5: Commit**

```bash
git add modules/library/layout.ts app/api/v1/library/layout/route.ts app/api/v1/acquisition/tick/route.ts app/settings/library-settings.tsx tests/library-layout.test.mjs tests/library-settings.test.mjs
git commit -m "feat: let admins set a base path per media type"
```

---

### Task 4: Select every episode in a season pack

**Files:**
- Create: `modules/acquisition/season-files.ts`
- Test: `tests/season-files.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `interface PackFile { id: number; name: string; size: number | null; streamable: boolean }`
  - `selectSeasonFiles(files: PackFile[], season: number): Array<{ episodeNumber: number; file: PackFile }>`
  - `episodeNumberOf(name: string, season: number): number | null`

- [ ] **Step 1: Write the failing test**

Create `tests/season-files.test.mjs`:

```javascript
import assert from "node:assert/strict";
import { test } from "node:test";
import { episodeNumberOf, selectSeasonFiles } from "../modules/acquisition/season-files.ts";

const file = (id, name, size = 1000) => ({ id, name, size, streamable: true });

test("common episode naming is understood", () => {
  assert.equal(episodeNumberOf("Show.S02E07.1080p.mkv", 2), 7);
  assert.equal(episodeNumberOf("Show - s02e07 - Title.mkv", 2), 7);
  assert.equal(episodeNumberOf("Show 2x07 Title.mkv", 2), 7);
  assert.equal(episodeNumberOf("Show.S02E07E08.mkv", 2), 7);
});

test("a file from another season is not claimed", () => {
  assert.equal(episodeNumberOf("Show.S03E07.mkv", 2), null);
  assert.equal(episodeNumberOf("Show 3x07.mkv", 2), null);
});

test("a file with no episode number is not claimed", () => {
  assert.equal(episodeNumberOf("Show.Season.2.Sample.mkv", 2), null);
  assert.equal(episodeNumberOf("readme.txt", 2), null);
});

test("a season pack yields one entry per episode, in order", () => {
  const selected = selectSeasonFiles([file(3, "Show.S02E03.mkv"), file(1, "Show.S02E01.mkv"), file(2, "Show.S02E02.mkv")], 2);
  assert.deepEqual(selected.map((entry) => entry.episodeNumber), [1, 2, 3]);
  assert.deepEqual(selected.map((entry) => entry.file.id), [1, 2, 3]);
});

test("when one episode appears twice the larger file wins", () => {
  const selected = selectSeasonFiles([file(1, "Show.S02E01.720p.mkv", 500), file(2, "Show.S02E01.1080p.mkv", 5000)], 2);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].file.id, 2);
});

test("samples, extras, and other seasons are skipped without a blocklist", () => {
  const selected = selectSeasonFiles([
    file(1, "Show.S02E01.mkv"), file(2, "sample.mkv"), file(3, "Show.S03E01.mkv"), file(4, "extras/behind the scenes.mkv"),
  ], 2);
  assert.deepEqual(selected.map((entry) => entry.file.id), [1]);
});

test("non-streamable files are never selected", () => {
  const selected = selectSeasonFiles([{ id: 1, name: "Show.S02E01.mkv", size: 10, streamable: false }], 2);
  assert.deepEqual(selected, []);
});

test("a pack with no recognizable episodes selects nothing, so the caller can fall back", () => {
  assert.deepEqual(selectSeasonFiles([file(1, "Show.Complete.Season.2.mkv")], 2), []);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/season-files.test.mjs`

Expected: FAIL, cannot find module `../modules/acquisition/season-files.ts`.

- [ ] **Step 3: Write minimal implementation**

Create `modules/acquisition/season-files.ts`:

```typescript
export interface PackFile { id: number; name: string; size: number | null; streamable: boolean }

/**
 * Read the episode number out of a release file name, but only when the file
 * belongs to the season being imported. Returning null for anything
 * unparseable is what removes samples, extras, and stray files without a
 * separate blocklist to maintain.
 */
export function episodeNumberOf(name: string, season: number): number | null {
  const patterns = [
    new RegExp(`(?:^|[^a-z0-9])s0*${season}[ ._-]*e(\\d{1,3})`, "i"),
    new RegExp(`(?:^|[^0-9])0*${season}x(\\d{1,3})(?:[^0-9]|$)`, "i"),
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(name);
    if (match) { const episode = Number(match[1]); if (Number.isSafeInteger(episode) && episode >= 0) return episode; }
  }
  return null;
}

/** One streamable file per episode of the requested season, largest wins, ascending. */
export function selectSeasonFiles(files: PackFile[], season: number) {
  const best = new Map<number, PackFile>();
  for (const file of files) {
    if (!file.streamable) continue;
    const episodeNumber = episodeNumberOf(file.name, season);
    if (episodeNumber === null) continue;
    const current = best.get(episodeNumber);
    if (!current || (file.size ?? 0) > (current.size ?? 0)) best.set(episodeNumber, file);
  }
  return [...best.entries()].sort((left, right) => left[0] - right[0]).map(([episodeNumber, file]) => ({ episodeNumber, file }));
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/season-files.test.mjs`

Expected: PASS, 8 tests.

- [ ] **Step 5: Commit**

```bash
git add modules/acquisition/season-files.ts tests/season-files.test.mjs
git commit -m "feat: pick every episode file out of a season pack"
```

---

### Task 5: Child asset progress roll-up

**Files:**
- Create: `modules/acquisition/children.ts`
- Test: `tests/acquisition-children.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces: `rollUpChildren(states: string[]): { state: "importing" | "stored" | "failed"; stored: number; failed: number; importing: number }`

- [ ] **Step 1: Write the failing test**

Create `tests/acquisition-children.test.mjs`:

```javascript
import assert from "node:assert/strict";
import { test } from "node:test";
import { rollUpChildren } from "../modules/acquisition/children.ts";

test("any child still importing keeps the acquisition importing", () => {
  assert.equal(rollUpChildren(["stored", "importing", "failed"]).state, "importing");
  assert.equal(rollUpChildren(["importing"]).state, "importing");
});

test("all children stored stores the acquisition", () => {
  assert.equal(rollUpChildren(["stored", "stored"]).state, "stored");
});

test("a partly imported season is a usable season, not a failure", () => {
  const result = rollUpChildren(["stored", "failed", "stored"]);
  assert.equal(result.state, "stored");
  assert.equal(result.stored, 2);
  assert.equal(result.failed, 1);
});

test("only a total loss fails the acquisition", () => {
  assert.equal(rollUpChildren(["failed", "failed"]).state, "failed");
});

test("no children yet means still importing, not already failed", () => {
  assert.equal(rollUpChildren([]).state, "importing");
});

test("unknown child states are treated as still working rather than silently dropped", () => {
  assert.equal(rollUpChildren(["probing", "stored"]).state, "importing");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/acquisition-children.test.mjs`

Expected: FAIL, cannot find module `../modules/acquisition/children.ts`.

- [ ] **Step 3: Write minimal implementation**

Create `modules/acquisition/children.ts`:

```typescript
/**
 * Roll one acquisition's child assets up into its own state. A season where
 * nine of ten episodes imported is a usable season, so only a total loss is
 * reported as a failure.
 */
export function rollUpChildren(states: string[]) {
  const stored = states.filter((state) => state === "stored").length;
  const failed = states.filter((state) => state === "failed").length;
  const importing = states.length - stored - failed;
  if (importing > 0 || states.length === 0) return { state: "importing" as const, stored, failed, importing };
  return { state: stored > 0 ? "stored" as const : "failed" as const, stored, failed, importing };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/acquisition-children.test.mjs`

Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
git add modules/acquisition/children.ts tests/acquisition-children.test.mjs
git commit -m "feat: roll child asset progress up to its acquisition"
```

---

### Task 6: Import a season as one asset per episode

**Files:**
- Modify: `modules/persistence.ts` (new `media_assets` columns, `missing` state allowed)
- Modify: `db/schema.ts`
- Modify: `modules/acquisition/service.ts` (`progressLibraryRequest` branches on season scope)
- Test: `tests/rendered-html.test.mjs` (extend the existing library-import test)

**Interfaces:**
- Consumes: `selectSeasonFiles` (Task 4), `rollUpChildren` (Task 5), `renderLibraryPath` (existing), `LocalLibraryClient.import` (existing).
- Produces: `media_assets` rows carrying `acquisition_id`, `season_number`, `episode_number`, `verified_at`.

- [ ] **Step 1: Write the failing test**

The existing test `a failed library import resumes and stores the ready TorBox file` in `tests/rendered-html.test.mjs` drives `progressLibraryRequest` through a fake D1 and a stubbed `fetch`. Add a sibling test in the same style for a season pack. Read that existing test first and mirror its fixture shape exactly; it builds a `database` object with `prepare`/`bind`/`first`/`run`/`batch` and stubs `globalThis.fetch` for the TorBox endpoints.

The new test asserts:

```javascript
// after driving progressLibraryRequest for an acquisition with scope "season 2"
assert.equal(importedPaths.length, 3, "one worker import job per episode in the pack");
assert.deepEqual(importedPaths.map((path) => path.replace(/.*Season 02\//, "")), [
  "Show - S02E01 - .mkv", "Show - S02E02 - .mkv", "Show - S02E03 - .mkv",
].map((name) => name));
assert.deepEqual(insertedScopes, ["season 2, episode 1", "season 2, episode 2", "season 2, episode 3"]);
```

Capture `importedPaths` from the stubbed `POST /v1/import/jobs` calls and `insertedScopes` from the fake database's `media_assets` inserts. Exact expected file names depend on the default template with a null episode title; assert with a regex on `S02E0\d` rather than an exact string if the rendered name proves brittle.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --test-name-pattern "season pack"`

Expected: FAIL, only one import job is created.

- [ ] **Step 3: Write minimal implementation**

In `modules/persistence.ts`, add the columns to the `media_assets` `CREATE TABLE` statement for fresh databases, and to the defensive `ALTER TABLE` loop for existing ones:

```typescript
"ALTER TABLE media_assets ADD COLUMN acquisition_id TEXT",
"ALTER TABLE media_assets ADD COLUMN season_number INTEGER",
"ALTER TABLE media_assets ADD COLUMN episode_number INTEGER",
"ALTER TABLE media_assets ADD COLUMN verified_at TEXT",
```

Add an index: `CREATE INDEX IF NOT EXISTS idx_media_assets_episode ON media_assets (tvdb_id, media_type, season_number, episode_number)`.

Mirror all four columns in `db/schema.ts`.

In `modules/acquisition/service.ts`, in `progressLibraryRequest`, replace the single-file branch with a season branch. When `requestScope.season !== null && requestScope.episode === null`:

```typescript
const episodes = selectSeasonFiles(match.files, requestScope.season);
if (episodes.length) return progressSeasonImport(database, row, match, episodes, local);
```

falling through to the existing single-file path when `episodes` is empty, so a mislabeled pack still imports something.

Add `progressSeasonImport`, which creates one asset row and one worker job per episode, then rolls the states up:

```typescript
async function progressSeasonImport(database: D1Database, row: AcquisitionRow, match: TorBoxDownload, episodes: Array<{ episodeNumber: number; file: { id: number; name: string } }>, local: { configured: boolean }) {
  if (!local.configured) throw new AcquisitionError("Local library storage is required to import a season.", 503, "library_storage_unavailable");
  const { layout } = await getLibrarySettings();
  const client = new LocalLibraryClient();
  const states: string[] = [];
  for (const { episodeNumber, file } of episodes) {
    const scope = `season ${row.season_number ?? scopeFromQuery(row.query).season}, episode ${episodeNumber}`;
    const existing = await database.prepare("SELECT id, state FROM media_assets WHERE tvdb_id = ? AND media_type = ? AND scope = ? LIMIT 1").bind(row.tvdb_id, row.media_type, scope).first<{ id: string; state: string }>();
    const assetId = existing?.id ?? crypto.randomUUID();
    if (existing?.state === "stored") { states.push("stored"); continue; }
    const source = await new TorBoxClient().getStreamSource(match.id, file.id);
    const relativePath = renderLibraryPath(layout, { mediaType: "series", title: row.title, year: yearFromRow(row), season: scopeFromQuery(row.query).season, episode: episodeNumber, episodeTitle: null, tvdbId: row.tvdb_id, sourceFileName: file.name });
    const job = await client.import({ id: assetId, sourceUrl: source.url, mediaType: "series", tvdbId: row.tvdb_id, fileName: safePath(file.name), relativePath });
    if (job.state === "stored") await persistEpisodeAsset(database, row, assetId, scope, scopeFromQuery(row.query).season, episodeNumber, relativePath, file.name, source.mediaType, job);
    else await upsertPendingAsset(database, row, assetId, scope, scopeFromQuery(row.query).season, episodeNumber, job.state === "failed" ? "failed" : "importing");
    states.push(job.state === "stored" ? "stored" : job.state === "failed" ? "failed" : "importing");
  }
  const summary = rollUpChildren(states);
  const detail = summary.state === "stored" ? `Stored ${summary.stored} of ${episodes.length} episodes in the Novi library.` : summary.state === "failed" ? "Every episode in this season failed to import." : `Importing ${episodes.length} episodes. ${summary.stored} done.`;
  await database.prepare("UPDATE acquisitions SET state = ?, torrent_id = ?, detail = ?, updated_at = ? WHERE id = ?").bind(summary.state, match.id, detail, new Date().toISOString(), row.id).run();
  return { id: row.id, state: summary.state, progress: episodes.length ? summary.stored / episodes.length : 0, detail, title: row.title, scope: row.scope };
}
```

`persistEpisodeAsset` mirrors the existing `persistLocalAsset` but takes an explicit asset id, scope, season, and episode, and additionally binds `acquisition_id`, `season_number`, `episode_number`, and `verified_at = now`. `upsertPendingAsset` writes or updates a row in state `importing` or `failed` with the same identifying columns and no file or stream rows. Add both beside `persistLocalAsset`.

Also update the existing single-file `persistLocalAsset` to bind `acquisition_id = row.id`, and `season_number`/`episode_number` from `scopeFromQuery(row.query)`, so movie and single-episode assets carry the same columns.

Note the tick already limits concurrent acquisitions; a season loops its episodes sequentially inside one acquisition, which keeps one season from saturating the connection on its own.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`

Expected: PASS, including the new season test and every existing test.

- [ ] **Step 5: Commit**

```bash
git add modules/persistence.ts db/schema.ts modules/acquisition/service.ts tests/rendered-html.test.mjs
git commit -m "feat: import every episode of a season as its own asset"
```

---

### Task 7: Verify what is actually on disk

**Files:**
- Modify: `services/media-worker.mjs` (add `POST /v1/assets/verify`)
- Modify: `modules/library/client.ts` (add `verifyAssets`)
- Modify: `modules/acquisition/service.ts` (`runAcquisitionTick` verifies a batch)
- Test: `tests/media-worker-library.test.mjs`

**Interfaces:**
- Consumes: `LocalLibraryClient` (existing).
- Produces:
  - `POST /v1/assets/verify` taking `{ ids: string[] }`, returning `{ results: Array<{ id: string; exists: boolean; size: number | null }> }`
  - `LocalLibraryClient.verifyAssets(ids: string[])`

- [ ] **Step 1: Write the failing test**

Append to `tests/media-worker-library.test.mjs` a test that boots the real worker against a temporary root, the same way `tests/media-worker-tick.test.mjs` does, writes a job sidecar and its file, then calls `/v1/assets/verify` for two ids: the real one and a fabricated one. Assert the real one reports `exists: true` with the right size and the fabricated one reports `exists: false`. Read `tests/media-worker-tick.test.mjs` first and reuse its spawn-and-teardown shape, including the `finally` block that kills the worker and removes the temporary directory.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/media-worker-library.test.mjs`

Expected: FAIL with a 404 from the worker, because the route does not exist.

- [ ] **Step 3: Write minimal implementation**

In `services/media-worker.mjs`, add the route:

```javascript
if (request.method === "POST" && url.pathname === "/v1/assets/verify") return verifyAssets(request, response);
```

and the handler:

```javascript
/** Report what is actually on disk right now. Novi trusts the filesystem, not its own records. */
async function verifyAssets(request, response) {
  const input = await body(request);
  const ids = Array.isArray(input.ids) ? input.ids.filter((id) => typeof id === "string" && /^[a-f0-9-]{36}$/i.test(id)).slice(0, 200) : [];
  const results = await Promise.all(ids.map(async (id) => {
    const job = await loadJob(id);
    const information = job?.target ? await fileStat(job.target) : null;
    return { id, exists: Boolean(information), size: information ? information.size : null };
  }));
  return json(response, 200, { results });
}
```

In `modules/library/client.ts`:

```typescript
/** Ask the worker which stored assets are still on disk under the current base. */
async verifyAssets(ids: string[]) { return this.json<{ results: Array<{ id: string; exists: boolean; size: number | null }> }>("/v1/assets/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) }); }
```

In `modules/acquisition/service.ts`, add a verification pass to `runAcquisitionTick`, before the reconciliation loop so a file that vanished is re-queued in the same tick:

```typescript
let verified = 0;
if (getLocalLibraryConfiguration().configured) {
  const stale = await database.prepare("SELECT id FROM media_assets WHERE state = 'stored' ORDER BY ifnull(verified_at, '') ASC LIMIT 50").all<{ id: string }>();
  if (stale.results.length) {
    try {
      const { results } = await new LocalLibraryClient().verifyAssets(stale.results.map((row) => row.id));
      const stamp = new Date().toISOString();
      await database.batch(results.map((result) => database.prepare("UPDATE media_assets SET state = ?, verified_at = ? WHERE id = ?").bind(result.exists ? "stored" : "missing", stamp, result.id)));
      verified = results.length;
    } catch { /* The worker may be restarting; the next tick retries. */ }
  }
}
```

Return `verified` in the tick summary alongside the existing counts.

An asset flipped to `missing` stops matching `findLocalAsset` (which filters `state = 'stored'`), so `enqueueRetention` sees no stored asset and queues a fresh download. That single mechanism covers a changed base, a manually deleted file, and an unmounted disk, and reverses itself when the file reappears.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/media-worker-library.test.mjs` — expected: PASS.

Run: `npm test` — expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add services/media-worker.mjs modules/library/client.ts modules/acquisition/service.ts tests/media-worker-library.test.mjs
git commit -m "feat: trust the disk when deciding whether media exists"
```

---

### Task 8: Availability and quality on the title page

**Files:**
- Create: `app/api/v1/library/status/route.ts`
- Create: `app/library-status.tsx`
- Modify: `app/title-actions.tsx` (movie and series roll-up)
- Modify: `app/title/[mediaType]/[tvdbId]/page.tsx` (episode rows)
- Modify: `app/title/title.module.css`
- Test: `tests/rendered-html.test.mjs`

**Interfaces:**
- Consumes: `describeQuality` (Task 1); `isAdmin` (existing); `LocalLibraryClient.verifyAssets` (Task 7).
- Produces:
  - `GET /api/v1/library/status?tvdbId=&mediaType=` returning `{ entries: StatusEntry[] }`
  - `interface StatusEntry { scope: string; seasonNumber: number | null; episodeNumber: number | null; state: string; quality: QualitySummary; path?: string }`
  - `useLibraryStatus(tvdbId, mediaType)` hook and `<AvailabilityLine entry={…} />` in `app/library-status.tsx`

- [ ] **Step 1: Write the failing test**

Append to `tests/rendered-html.test.mjs`:

```javascript
test("library status requires a signed-in user", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-status-auth`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(new Request("http://localhost/api/v1/library/status?tvdbId=42&mediaType=movie"), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
  assert.ok(response.status === 200 || response.status === 401, `unexpected ${response.status}`);
  if (response.status === 200) {
    const body = await response.json();
    assert.ok(Array.isArray(body.entries));
  }
});

test("library status rejects a nonsense title reference", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-status-bad`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(new Request("http://localhost/api/v1/library/status?tvdbId=abc&mediaType=banana"), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(response.status, 400);
});
```

The first test accepts either status because whether Supabase is configured in the test environment decides it; what it pins down is that a 200 always carries an `entries` array.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- --test-name-pattern "library status"`

Expected: FAIL, the route does not exist (404, not 400).

- [ ] **Step 3: Write minimal implementation**

Create `app/api/v1/library/status/route.ts`:

```typescript
import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { describeQuality } from "@/modules/library/quality";
import { getLibrarySettings } from "@/modules/library/settings";
import { getLocalLibraryConfiguration } from "@/modules/library/config";
import { LocalLibraryClient } from "@/modules/library/client";
import { ensureNoviSchema } from "@/modules/persistence";
import { getRuntimeBindings } from "@/modules/runtime";

export async function GET(request: Request) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to see library availability.");
  const parameters = new URL(request.url).searchParams;
  const tvdbId = Number(parameters.get("tvdbId"));
  const mediaType = parameters.get("mediaType");
  if (!Number.isSafeInteger(tvdbId) || tvdbId < 1 || (mediaType !== "series" && mediaType !== "movie")) return problem(400, "invalid_status_query", "A valid TVDB ID and media type are required.");
  const database = getRuntimeBindings().DB;
  if (!database) return Response.json({ entries: [] }, { headers: { "cache-control": "private, no-store" } });
  await ensureNoviSchema(database);
  const assets = await database.prepare("SELECT a.id, a.scope, a.season_number AS seasonNumber, a.episode_number AS episodeNumber, a.state, a.container, a.duration, f.size, f.storage_key AS relativePath FROM media_assets a LEFT JOIN media_files f ON f.asset_id = a.id WHERE a.tvdb_id = ? AND a.media_type = ?").bind(tvdbId, mediaType).all<Record<string, unknown>>();
  const stored = assets.results.filter((row) => row.state === "stored").map((row) => String(row.id));
  const present = new Map<string, boolean>();
  if (stored.length && getLocalLibraryConfiguration().configured) {
    try { for (const result of (await new LocalLibraryClient().verifyAssets(stored)).results) present.set(result.id, result.exists); }
    catch { /* Worker unreachable: fall back to the recorded state rather than lying either way. */ }
  }
  const streams = await database.prepare("SELECT asset_id AS assetId, codec_type AS codecType, codec_name AS codecName, width, height, channels FROM media_streams WHERE asset_id IN (SELECT id FROM media_assets WHERE tvdb_id = ? AND media_type = ?)").bind(tvdbId, mediaType).all<Record<string, unknown>>();
  const { layout } = await getLibrarySettings();
  const entries = assets.results.map((row) => {
    const id = String(row.id);
    const exists = present.has(id) ? present.get(id) : row.state === "stored";
    const own = streams.results.filter((stream) => stream.assetId === id).map((stream) => ({ codecType: String(stream.codecType), codecName: stream.codecName === null ? null : String(stream.codecName), width: stream.width === null ? null : Number(stream.width), height: stream.height === null ? null : Number(stream.height), channels: stream.channels === null ? null : Number(stream.channels) }));
    const entry: Record<string, unknown> = {
      scope: String(row.scope), seasonNumber: row.seasonNumber === null ? null : Number(row.seasonNumber), episodeNumber: row.episodeNumber === null ? null : Number(row.episodeNumber),
      state: exists ? row.state : "missing",
      quality: describeQuality(own, { size: row.size === null ? null : Number(row.size) }, { container: row.container === null ? null : String(row.container), duration: row.duration === null ? null : Number(row.duration) }),
    };
    if (isAdmin(user) && row.relativePath) entry.path = `${layout[mediaType === "series" ? "series" : "movie"].base || "<server default>"}/${row.relativePath}`;
    return entry;
  });
  return Response.json({ entries }, { headers: { "cache-control": "private, no-store" } });
}

function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Library status error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
```

`media_files.storage_key` holds the relative path written by `persistLocalAsset`; confirm this while implementing and, if it holds something else, store the relative path there so the admin path line is correct.

Create `app/library-status.tsx` exporting:

- `useLibraryStatus(tvdbId: number, mediaType: "series" | "movie")` — fetches once on mount inside `requestAnimationFrame`, returns `StatusEntry[]`, and returns `[]` on any failure so the page degrades to showing nothing rather than an error.
- `formatSize(bytes?: number)` — `4.2 GB` style, using binary units.
- `<AvailabilityLine entry={entry | undefined} />` — renders `✓ On server · 1080p · H.264 · 5.1 · 4.2 GB` from the present fields joined by ` · `, or `Streams on demand` when `entry` is missing or its state is not `stored`. Fields absent from `quality` are simply not rendered.
- `entryFor(entries, seasonNumber, episodeNumber)` — finds an entry by numeric season and episode, falling back to `null`.

In `app/title-actions.tsx`, call `useLibraryStatus` in `TitleActions` and render:

- For a movie: `<AvailabilityLine entry={entryFor(entries, null, null)} />` inside `styles.titleHistory`.
- For a series: a roll-up `{storedEpisodes} of {episodes.length} episodes on server` where `storedEpisodes` counts entries with `state === "stored"` and a non-null `episodeNumber`.

In `EpisodeActions`, accept an optional `entry` prop and render `<AvailabilityLine entry={entry} />` beside the existing watched state. Pass it from the title page: the page already maps episodes, so call `useLibraryStatus` once in a small client wrapper rather than once per row. Add a client component `SeasonEpisodeList` if threading the prop from the server page proves awkward; a single fetch for the page is the requirement, not the exact component split.

Add `.availability` styling to `app/title/title.module.css`, quiet and inline, matching `.retention`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test` — expected: PASS.

Run: `npm run lint` — expected: 0 errors.

- [ ] **Step 5: Commit**

```bash
git add app/api/v1/library/status/route.ts app/library-status.tsx app/title-actions.tsx "app/title/[mediaType]/[tvdbId]/page.tsx" app/title/title.module.css tests/rendered-html.test.mjs
git commit -m "feat: show downloaded state and quality on the title page"
```

---

## Final verification

```bash
npm run lint    # 0 errors, 4 pre-existing warnings
npm test        # all green
```

Then run the app and confirm by hand:

1. Settings shows a Base path per media type; saving a relative path or `/etc` is refused with a readable reason; saving a real directory succeeds and the preview shows the full path.
2. With the worker running, `POST /api/v1/acquisition/tick` (with the worker token) returns a `roots` object.
3. A movie already stored shows `✓ On server · <resolution> · <codec> · <size>` on its title page.
4. Changing a base makes previously stored titles report `Streams on demand` on the next tick, and retention-marked titles re-queue.
5. A series page shows the `N of M episodes on server` roll-up and per-episode lines.
