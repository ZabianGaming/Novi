# My Content Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "My Content" tab on desktop, mobile and the TV app that lists the household's AirLocked TorBox web downloads and plays them.

**Architecture:** The TorBox client learns web downloads (`webdl/mylist`, `webdl/requestdl`). A TorBox source becomes `{kind, id, fileId}`. Torrent provider keys stay `<id>:<file>`; web keys are `web:<id>:<file>`. Web videos register as catalog items `item_custom_web_<id>_<file>` with no TVDB context and play through the existing cloud session path (`playback-info` → `torbox-direct`).

**Tech Stack:** Next.js app router on vinext, Cloudflare Workers, Supabase, `node --test`, and the ES5 webOS standalone client.

**Spec:** [my-content-design.md](my-content-design.md) (Phase 1 only).

## Global Constraints

- No database change in Phase 1.
- Torrent provider keys, source IDs (`source_torbox_<id>_<file>`) and every existing torrent behaviour stay byte-for-byte unchanged.
- Web keys and IDs:
  - provider key `web:<id>:<file>`
  - source ID `source_torbox_web_<id>_<file>`
  - item ID `item_custom_web_<id>_<file>`, kind `movie`, no external IDs
  - fingerprint `torbox:web:<id>:<file>`
- Watch URL: `/watch/web/<webId>/<fileId>`.
- Viewing requires a signed-in household member. No admin gate in Phase 1.
- List only web downloads that are `airlocked`, ready, and have a playable video file. Exclude audio-only files.
- Display title is the file name without its extension and without a trailing 11-character YouTube ID. That ID is the last token, separated by a space, `_`, `-` or brackets.
- The listing is cached per Worker isolate for 60 s.
- Web sources have no subtitles, no resume, no history and no provider conversion (`providerStreaming`).
- TorBox CDN links for web downloads embed the account key. They pass through the existing `assertBrowserSafeTorBoxUrl` unchanged.
- The TV app version goes from 0.6.33 to 0.6.34 in `scripts/build-webos.mjs`.
- tsx tests compiled through `vm` stub `require` by exact specifier. Update the stub maps when adding imports.

## Review Focus

1. **A web download whose file is a non-video (e.g. `.zip`, `.jpg`) or audio.** It must not be listed, and `/watch/web/...` for it returns 404, not a broken player. *Task 3 and Task 4 tests.*
2. **An existing torrent row with key `123:4`.** It must still parse as a torrent everywhere: `playback-info`, `direct-url` renew, `torboxInput`. *Task 2 test.*
3. **A web source asked for `providerStreaming`** (an incompatible browser format). It must return a clear 409, not call the torrent stream API with a web ID. *Task 2 test.*
4. **A web download that is no longer AirLocked, or was deleted.** Opening its old URL must 404 and must not register a catalog item. *Task 4 test.*
5. **Progress saving on the TV for a custom item.** It must not send a progress write with an undefined `tvdbId`, which the API would reject with a 400 every 10 s. *Task 6: assert `save` is skipped for custom items.*

---

### Task 1: TorBox client web downloads

**Files:**
- Modify: `modules/torbox/client.ts`
- Test: `tests/torbox-web-downloads.test.mjs` (new)

**Interfaces:**
- Produces:
  - `export type TorBoxSourceKind = "torrent" | "web"`
  - `TorBoxDownload` gains optional `kind?: TorBoxSourceKind` and `createdAt?: string | null`. Torrent normalization leaves them unset.
  - `TorBoxClient.listWebDownloads(): Promise<TorBoxDownload[]>`: paged `webdl/mylist?limit&offset&bypass_cache=true`, same paging and size guards as `listDownloads`. An empty-account response maps to `[]`.
  - `TorBoxClient.getWebDownload(id: number): Promise<TorBoxDownload | null>`: `webdl/mylist?id=<id>&bypass_cache=true`, which returns a single object. A 404 maps to `null`.
  - `TorBoxClient.getStreamSource(id, fileId, kind: TorBoxSourceKind = "torrent")`: for `"web"`, metadata comes from `getWebDownload` and the link from `webdl/requestdl` with params `token, web_id, file_id, redirect=false`.
  - Private `requestDownloadSource(id, fileId, kind)` keeps every existing link check.

- [ ] **Step 1: Write failing tests**
  - Use a stub `fetcher` passed to `new TorBoxClient(fetcher)`, with `TORBOX_API_KEY` set in the env as other TorBox tests do.
  - **`web downloads normalize from webdl/mylist`:**
    - Fixture record: `id 2225818`, `name "Song lWhqORImND0.mp4"`, `download_state "completed"`, `download_finished true`, `airlocked true`, `created_at "2026-11-07T01:43:55Z"`, `files [{id 0, short_name "Song lWhqORImND0.mp4", size 525659410, mimetype "video/mp4"}]`.
    - Assert `kind === "web"`, `ready`, `airlocked`, `createdAt === "2026-11-07T01:43:55Z"` and `files[0].streamable`.
  - **`getStreamSource for web uses webdl/requestdl`:** assert the requested path is `/webdl/requestdl` with `web_id=2225818&file_id=0`, never `/torrents/`.
  - **`web stream link keeps the unsafe-destination checks`:** `data: "https://api.torbox.app/x"` rejects with code `torbox_stream_policy_blocked`.
  - **`getWebDownload returns null on 404`.**

- [ ] **Step 2: Run** `node --test tests/torbox-web-downloads.test.mjs`. Expected: FAIL, because `listWebDownloads` is not a function.

- [ ] **Step 3: Implement.** Add a `TorBoxWebRecord` (torrent record fields plus `created_at`). Add `normalizeWebDownload`, which reuses `normalizeDownload` and adds `kind` and `createdAt`. Extend the empty-list exception in `call()` to `webdl/mylist?` too: confirm the provider's empty-account `detail` text first, or treat `data: []` / a 404 with `success:false` as empty only for that path.

- [ ] **Step 4: Run** the new test and `node --test tests/airlock.test.mjs tests/torbox-direct-security.test.mjs tests/direct-downloads.test.mjs`. Expected: PASS.

- [ ] **Step 5: Commit** with message `Read TorBox web downloads and their stream links`.

### Task 2: Web source keys through the stream guard and playback routes

**Files:**
- Create: `modules/torbox/source-key.ts`
- Modify:
  - `modules/torbox/stream-guard.ts` (`getGuardedTorBoxSource`, `getSource`)
  - `app/api/v1/items/[itemId]/playback-info/route.ts` (lines 76–89 and `torboxInput`)
  - `app/api/v1/playback/sessions/[id]/direct-url/route.ts` (~line 38)
- Test: `tests/torbox-source-key.test.mjs` (new). Also extend the existing playback-info tests if they stub the guard.

**Interfaces:**
- Consumes: `TorBoxSourceKind` and `getStreamSource(id, fileId, kind)` from Task 1.
- Produces:
  - `export interface TorBoxSourceRef { kind: TorBoxSourceKind; id: number; fileId: number }`
  - `export function parseTorBoxSourceKey(key: string): TorBoxSourceRef | null` accepts `^(\d+):(\d+)$` (torrent) and `^web:(\d+):(\d+)$` (web). IDs must be safe integers, `id ≥ 1` and `fileId ≥ 0`.
  - `export function torBoxSourceKey(ref: TorBoxSourceRef): string`
  - `getGuardedTorBoxSource(id, fileId, options & { kind?: TorBoxSourceKind })`:
    - The cache key gains a `web:` prefix for web sources.
    - `kind: "web"` with `providerStreaming: true` throws `TorBoxStreamGuardError("This video can only play in its original format.", 409, "torbox_web_conversion_unsupported")`.

- [ ] **Step 1: Write failing tests**
  - **`parseTorBoxSourceKey`:**
    - `"123:4"` gives `{kind:"torrent",id:123,fileId:4}`.
    - `"web:2225818:0"` gives a web ref.
    - `"web:0:1"`, `"web:1"`, `"1:2:3"` and `"x:1:2"` give `null`.
    - It round-trips with `torBoxSourceKey`.
  - **`web provider streaming is refused`:** call `getGuardedTorBoxSource(1, 0, { kind: "web", providerStreaming: true })` with a stub configuration, and expect a rejection with code `torbox_web_conversion_unsupported`.

- [ ] **Step 2: Run** `node --test tests/torbox-source-key.test.mjs`. Expected: FAIL, because the module is not found.

- [ ] **Step 3: Implement**
  - Replace the three `/^(\d+):(\d+)$/` parses (playback-info line 78, `torboxInput`, direct-url) with `parseTorBoxSourceKey`, passing `kind` through to `getGuardedTorBoxSource` and `getStreamSource`.
  - In playback-info, when the ref is web and `providerStreaming` would be chosen, return `problem(409, "direct_source_incompatible", "This video's format can't play in this browser.")` before calling `supportsWebStreaming`.

- [ ] **Step 4: Run** the new test and `node --test tests/*playback-info*.test.mjs tests/*direct-url*.test.mjs` (whatever exists). Expected: PASS.

- [ ] **Step 5: Commit** with message `Carry web download sources through playback`.

### Task 3: My Content listing and API

**Files:**
- Create:
  - `modules/my-content/library.ts`
  - `app/api/v1/my-content/route.ts`
- Test: `tests/my-content-library.test.mjs` (new)

**Interfaces:**
- Consumes: `TorBoxClient.listWebDownloads` from Task 1.
- Produces:
  - `export interface MyContentItem { id: string; webId: number; fileId: number; title: string; fileName: string; size: number | null; addedAt: string | null; href: string }`
    - `id` is `"web:<webId>:<fileId>"`.
    - `href` is `/watch/web/<webId>/<fileId>`.
  - `export function myContentTitle(fileName: string): string`
  - `export function isMyContentVideo(file: TorBoxFile): boolean`: the MIME type starts with `video/`, or the extension is one of `mkv|mp4|m4v|webm|avi|mov`.
  - `export function myContentItems(downloads: TorBoxDownload[]): MyContentItem[]`:
    - Includes only downloads that are AirLocked and ready, one item per video file.
    - Sorted by `addedAt` descending, then by title.
  - `export async function listMyContent(client?: TorBoxClient): Promise<MyContentItem[]>`: cached 60 s per isolate, keyed by the SHA-256 of the configured API key.
  - `GET /api/v1/my-content` responds:
    - 200 `{ items: MyContentItem[] }` with `NO_STORE`
    - 401 when signed out
    - the `TorBoxClientError` status and message on TorBox failure
    - otherwise 502 "TorBox is temporarily unavailable. Try again shortly."

- [ ] **Step 1: Write failing tests**
  - **`myContentTitle`:**

    | Input | Expected |
    |---|---|
    | `"Old MacDonald Had A Farm Super Simple Songs lWhqORImND0.mp4"` | `"Old MacDonald Had A Farm Super Simple Songs"` |
    | `"Trip [dQw4w9WgXcQ].mkv"` | `"Trip"` |
    | `"Family_Vacation_2024.mp4"` | `"Family Vacation 2024"` (underscores become spaces) |
    | `"video.mp4"` | `"video"` |
    | `".mp4"` | `".mp4"` (never empty) |

  - **`myContentItems`:**
    - Downloads that are not AirLocked, not ready, `.zip` only, or `.mp3` only produce no items.
    - A download with two videos produces two items.
    - Sorting puts the newest first.
  - **`route requires sign-in`:** compile the route with a `getNoviUser` stub returning `null` and expect 401.

- [ ] **Step 2: Run** `node --test tests/my-content-library.test.mjs`. Expected: FAIL, because the module is not found.

- [ ] **Step 3: Implement** the module and the route.

- [ ] **Step 4: Run** the test. Expected: PASS.

- [ ] **Step 5: Commit** with message `List AirLocked web downloads as My Content`.

### Task 4: Watch route and catalog registration for web videos

**Files:**
- Modify:
  - `app/watch/playback-target.ts`
  - `modules/media-sources/transient-registration.ts`
  - `modules/playback/watch-props.ts`
  - `app/api/v1/tv/standalone/player.ts` (the `itemId` regex)
- Create: `app/watch/web/[webId]/[fileId]/page.tsx`
- Test: `tests/my-content-playback.test.mjs` (new). Also extend the existing `parsePlaybackTarget` tests.

**Interfaces:**
- Consumes:
  - `TorBoxClient.getWebDownload` from Task 1
  - `isMyContentVideo` and `myContentTitle` from Task 3
  - the web key format from Task 2
- Produces:
  - `WatchPlaybackProps` gains `webId?: string` and `title?: string`.
  - `parsePlaybackTarget("/watch/web/12/0")` returns `{ webId: "12", fileId: "0", context: null, ... }`. TVDB query params are ignored for web targets (context is always `null`).
  - `export async function registerCustomPlaybackSource(database: D1Database | undefined, input: { webId: number; fileId: number; title: string; fileName: string }): Promise<string>`:
    - Returns `item_custom_web_<webId>_<fileId>`.
    - Writes the item and a source with the Global Constraints IDs, in both the cloud and local branches, like `registerTorboxPlaybackSource` but with an empty external-ID list.
  - `resolveWatchPlayback` web branch:
    - Loads `getWebDownload(webId)` and requires it to be AirLocked and ready, with the file present and passing `isMyContentVideo`. Otherwise it throws `WebContentNotFoundError` (exported from `watch-props.ts`).
    - Registers the source and returns `{ ...props, canonicalItemId, sourceId: "source_torbox_web_<id>_<file>", title, fallbackHlsHref: undefined }`.
  - The page calls `notFound()` on non-numeric params or `WebContentNotFoundError`.
  - The TV `itemId` regex also accepts `item_custom_web_\d+_\d+`.
  - The playback resolve route maps `WebContentNotFoundError` to 404 `{ detail: "This video is no longer saved in AirLock." }`.

- [ ] **Step 1: Write failing tests**
  - **`parsePlaybackTarget accepts web targets`:** context is null even with `?tvdbId=1&mediaType=movie&name=x`. `"/watch/web/x/0"` throws.
  - **`resolveWatchPlayback web`:** with stubbed client and registration, an AirLocked video registers `item_custom_web_12_0`. Not AirLocked, deleted (`null`), and a `.zip` file each throw `WebContentNotFoundError` and do not call registration.
  - **`registerCustomPlaybackSource local`:** using `createLocalD1`, assert the `media_sources` row has `provider_key "web:12:0"` and the item kind is `movie`.

- [ ] **Step 2: Run** `node --test tests/my-content-playback.test.mjs`. Expected: FAIL.

- [ ] **Step 3: Implement.** In `player.tsx`, show `title` in the player heading when `context` is null, if the heading currently renders only from context. Change nothing else in the player.

- [ ] **Step 4: Run** the new test plus `node --test tests/*playback-target*.test.mjs tests/*watch-props*.test.mjs` (whatever exists). Expected: PASS.

- [ ] **Step 5: Commit** with message `Play My Content videos through the watch route`.

### Task 5: Desktop and mobile My Content tab

**Files:**
- Create:
  - `app/my-content/page.tsx`
  - `app/my-content/my-content-library.tsx` (client)
  - `app/my-content/my-content.module.css`
- Modify: `app/catalog-header.tsx` (`CatalogSection` gains `"my-content"`, plus a desktop link after Playlists and a mobile link with icon `film` or the nearest existing `MobileIcon`)
- Test: extend the `rendered-html` test to assert `/my-content` renders the header with `aria-current` on My Content.

**Interfaces:**
- Consumes: `GET /api/v1/my-content` from Task 3.
- Produces: the page follows `app/playlists/page.tsx` (same header and auth redirect).
- The client component:
  - fetches the list, then shows a grid of placeholder cards: a gradient tile with the title, plus size and added date, linking to `href`;
  - shows loading, empty ("No videos saved in AirLock yet. Save a web download to AirLock in TorBox and it will appear here.") and error states with a Retry button.

- [ ] **Step 1: Write the failing rendered-html assertion.** Run `npm test`. Expected: FAIL on `/my-content`.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run** `npm test`. Expected: all pass.
- [ ] **Step 4: Commit** with message `Add the My Content tab`.

### Task 6: TV standalone My Content view

**Files:**
- Modify:
  - `app/api/v1/tv/standalone/handler.ts` (section `"my-content"` returns `{ items: await listMyContent() }`)
  - `installer/webos/standalone/launcher.js`
  - `installer/webos/standalone/index.html` (or wherever nav buttons live)
  - `installer/webos/standalone/player.js`
  - `scripts/build-webos.mjs` (version 0.6.34)
- Test: extend the existing standalone launcher/player tests (the files that load `launcher.js`/`player.js` in a VM).

**Interfaces:**
- Consumes:
  - `MyContentItem` from Task 3
  - the `/watch/web/...` resolve flow and the TV `itemId` regex from Task 4
- Produces:
  - A `"my-content"` nav view rendered as a `grid` like Playlists, with title-only cards: no poster, the title drawn on the card.
  - Selecting a card calls `player.openCustom(item, returnTo)`.
  - `openCustom` sets `state = { custom: true, context: { name: item.title }, key: "custom:" + item.id, ... }`, then runs `register` → `resolve({ href: item.href })` → `delivery` → `setStream`.
  - For custom state it skips:
    - the `progress` read
    - `resume`
    - `acquire`
    - `save` and the heartbeat progress save (the heartbeat itself is kept)
    - `offerNext`
  - It hides the replace-version button for custom state.

- [ ] **Step 1: Write failing tests**
  - **`handler my-content section`:** returns items with a stubbed `listMyContent`.
  - **`openCustom`:** with a stubbed `call`, `openCustom` issues `register`, `resolve` with `/watch/web/12/0`, then `delivery` with `id: "item_custom_web_12_0"`. Over a simulated 10 s heartbeat it never calls `progress`.

- [ ] **Step 2: Run** the affected test files. Expected: FAIL.
- [ ] **Step 3: Implement** in ES5 style, matching the file.
- [ ] **Step 4: Run** `npm test` and `npm run build:webos -- standalone`. Expected: PASS, and an IPK is built at version 0.6.34.
- [ ] **Step 5: Commit** with message `Add My Content to the TV app`.

### Task 7: Release to preview

- [ ] Update `CHANGELOG.md` (My Content Phase 1, TV 0.6.34). In `docs/planning/my-content-design.md`, mark Phase 1 as implemented.
- [ ] Run `npm test`. Expected: all pass, with the count above 1,412.
- [ ] Commit, `git push origin airlock-custom-content`, then confirm `git rev-parse HEAD` equals `git ls-remote origin airlock-custom-content`.
- [ ] Run `npm run deploy:cloud -- preview` and report the upload and smoke results separately.
- [ ] Hosted check: sign in on preview, open My Content, and play one web download on desktop. Then hand the IPK to the owner for the TV check.
