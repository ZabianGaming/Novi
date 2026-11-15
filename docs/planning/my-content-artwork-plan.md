# My Content Artwork Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** YouTube and Drive thumbnails on video cards, optional collection posters and wallpapers, a collections-first My Content page, and a page for each collection. The same comes to the TV.

**Architecture:**
- Thumbnail URLs are derived on the server from each TorBox web download's `original_url` and sent as `imageUrl`.
- Collection artwork is base64 in one new Supabase table. The browser shrinks uploads before sending them.
- Artwork is served from a signed, immutable URL that needs no session, so plain `<img>` tags work on the web and the TV. Everything else reuses the Phase 2 listing and routes.

**Tech Stack:** Next.js app router on vinext, Cloudflare Workers (Cache API), Supabase via supabase-js with the service role, `node --test`, PGlite migration tests, and the ES5 webOS client.

**Spec:** [my-content-artwork-design.md](my-content-artwork-design.md)

## Global Constraints

- **Migration:** `supabase/migrations/202611140002_custom_collection_images.sql`. It is additive only. RLS is on, grants go to `service_role` only, and the owner runs it manually.
- **Table** `novi_custom_collection_images`:
  - `server_id`
  - `collection_id` (FK, `on delete cascade`)
  - `kind` in `('poster','wallpaper')`
  - `content_type` in `('image/jpeg','image/webp')`
  - `data`: base64 text, at most 1,400,000 characters
  - `updated_at`
  - primary key `(collection_id, kind)`
- **YouTube thumbnails:** `https://i.ytimg.com/vi/<id>/hqdefault.jpg`, where `id` matches `^[A-Za-z0-9_-]{11}$`.
- **Drive thumbnails:** `https://drive.google.com/thumbnail?id=<id>&sz=w640`, where `id` matches `^[A-Za-z0-9_-]{10,200}$`.
- `original_url` itself is never sent to clients.
- **Uploads:**
  - The body is at most 1,048,576 bytes and must have a JPEG (`FF D8 FF`) or WebP (`RIFF`…`WEBP`) signature.
  - Errors: 413 when too large, 415 for the wrong type, 404 for an unknown collection.
  - Before sending, the browser fits a poster within 800×1200 or a wallpaper within 1920×1080 (never enlarging), then encodes WebP at quality 0.82, falling back to JPEG at 0.85.
- **Image URL:** `/api/v1/my-content/images/<collectionId>/<kind>/<version>?sig=<hex>`.
  - `version` is `updated_at` in milliseconds.
  - `sig` is the hex HMAC-SHA-256 of `serverId:collectionId:kind:version`. The key is the HMAC of the label `"novi-my-content-images"`, keyed by `NOVI_CONFIG_ENCRYPTION_KEY`.
  - A bad signature returns 404.
  - Success is served with `cache-control: public, max-age=31536000, immutable`.
- **Fallbacks:**
  - Poster: the uploaded poster, then the uploaded wallpaper, then the first available video's `imageUrl`, then `null` (a title tile).
  - Wallpaper: the uploaded wallpaper, then the uploaded poster, then the first video's `imageUrl`, then `null` (a gradient).
- **Routes:** `/my-content` (collections), `/my-content/all` (every video) and `/my-content/collections/[id]` (one collection).
- **TV:** version 0.6.36. Use the `padding-top` aspect technique (Chromium 68 has no `aspect-ratio`).
- **Line endings:** keep each file's existing endings.

## Review Focus

1. **A YouTube link with extra parameters or an unusual path**, for example `youtube.com/watch?v=ID&t=30s&list=…`, `youtube.com/shorts/ID`, or a Drive link like `open?id=ID`. The right thumbnail appears. A look-alike host such as `youtube.com.evil.test` gets none. *Task 1 test.*
2. **An artwork URL that has been tampered with:** a wrong `sig`, another server's signature, or a changed `kind` or `version`. It returns 404 and never reads the database. *Task 3 test.*
3. **An image uploaded as PNG, or larger than 1 MB, sent straight to the API** (skipping the browser shrinking). It is rejected with 415 or 413, and nothing is stored. *Task 2 test.*
4. **The artwork table missing** (the migration hasn't run). My Content still loads, the cards use video thumbnails, and the editor says "Artwork needs the database update". *Task 3 test.*
5. **A collection page for a deleted or unknown ID**, or opened by a member when the collection is empty. It shows "This collection isn't available" with a link back to My Content, not an error. *Task 4 test.*

---

### Task 1: Video thumbnails from the source link

**Files:**
- Modify:
  - `modules/torbox/client.ts` (web normalization keeps `sourceUrl`)
  - `modules/my-content/library.ts`
- Create: `modules/my-content/thumbnails.ts`
- Test: `tests/my-content-thumbnails.test.mjs` (new), plus extend `tests/torbox-web-downloads.test.mjs`.

**Interfaces:**
- `TorBoxDownload` gains `sourceUrl?: string | null`. It is set only by `normalizeWebDownload` from `original_url`, and only when that is an `https:` URL.
- `export function thumbnailFor(sourceUrl: string | null | undefined): string | null` lives in `thumbnails.ts`.
  - YouTube hosts: `youtu.be`, `youtube.com`, `www.youtube.com`, `m.youtube.com`, `music.youtube.com`.
  - YouTube ID locations: the `v` query parameter, or the path `/shorts/<id>`, `/live/<id>` or `/embed/<id>`, or `youtu.be/<id>`.
  - Drive host: `drive.google.com`, with the ID from `/file/d/<id>`, or the `id` query parameter on `/open` or `/uc`.
  - The host must match exactly.
- `MyContentItem` gains `imageUrl: string | null`.

- [ ] **Step 1: Write failing tests**
  - **`thumbnailFor`:**

    | Input | Result |
    |---|---|
    | `https://youtu.be/HF5vGPU4vUo?si=x` | `https://i.ytimg.com/vi/HF5vGPU4vUo/hqdefault.jpg` |
    | `https://www.youtube.com/watch?v=LrAtBtQnvCE&t=30s` | that ID's `hqdefault` URL |
    | `https://m.youtube.com/shorts/aGaJ4CryS7g` | that ID's `hqdefault` URL |
    | `https://drive.google.com/file/d/1z3exqZG6touJ0dslhPvUVgc6HA3ZUePt/view?usp=sharing` | `https://drive.google.com/thumbnail?id=1z3exqZG6touJ0dslhPvUVgc6HA3ZUePt&sz=w640` |
    | `https://drive.google.com/open?id=1SFgAbCdEfGh` | the Drive thumbnail URL for that ID |

  - It returns `null` for:
    - `https://youtube.com.evil.test/watch?v=HF5vGPU4vUo`
    - `http://youtu.be/HF5vGPU4vUo`
    - `https://youtu.be/short`
    - `https://example.com/video.mp4`
    - `""`, `null`, and `"not a url"`
  - **Web normalization:** a record with `original_url` gives `sourceUrl`. A record with `original_url: "javascript:x"` gives `sourceUrl: null`.
  - **`myContentItems`:** each item carries `imageUrl` from `thumbnailFor(download.sourceUrl)`, and `"original_url"` never appears in `JSON.stringify(items)`.
- [ ] **Step 2: Run** `node --test tests/my-content-thumbnails.test.mjs tests/torbox-web-downloads.test.mjs tests/my-content-library.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** with message `Add YouTube and Drive thumbnails to My Content videos`.

### Task 2: Artwork table, store and upload route

**Files:**
- Create:
  - `supabase/migrations/202611140002_custom_collection_images.sql`
  - `modules/my-content/artwork.ts`
  - `app/api/v1/my-content/collections/[id]/images/[kind]/route.ts` (PUT, DELETE)
- Test: `tests/my-content-artwork.test.mjs` (new): a PGlite migration test, store tests with a fake PostgREST, and vm route tests.

**Interfaces:**
- Consumes `CollectionStorageError` from `collections.ts`. Reuse it; `missingTable` is detected the same way.
- Produces, in `artwork.ts`:
  - `export type ArtworkKind = "poster" | "wallpaper"`
  - `export class ArtworkInputError extends Error { status: 400 | 413 | 415 }`
  - `export function checkImage(contentType: string | null, bytes: Uint8Array): "image/jpeg" | "image/webp"`: throws `ArtworkInputError` with 415 for a wrong type or signature, and 413 when over 1,048,576 bytes.
  - `export async function listArtworkVersions(): Promise<Map<string, Partial<Record<ArtworkKind, number>>>>`: selects `collection_id,kind,updated_at` only.
  - `export async function readArtwork(collectionId: string, kind: ArtworkKind): Promise<{ contentType: string; bytes: Uint8Array; version: number } | null>`
  - `export async function saveArtwork(collectionId: string, kind: ArtworkKind, contentType: "image/jpeg" | "image/webp", bytes: Uint8Array): Promise<number | null>`:
    - returns the new version;
    - returns `null` when the collection isn't this server's (it checks `novi_custom_collections` first);
    - upserts on `(collection_id, kind)`.
  - `export async function deleteArtwork(collectionId: string, kind: ArtworkKind): Promise<boolean>`
- The route behaves like the Phase 2 routes for sign-in (401), admin (403), UUID (404) and kind (404). It reads the body as an `ArrayBuffer` with a 1,048,576-byte limit and then calls `checkImage`.
  - PUT returns 200 `{ version }`.
  - DELETE returns 204, or 404 when there was no image.
  - `CollectionStorageError` with `missingTable` returns 503 "Artwork needs the database update. Ask the owner to run the My Content artwork migration."; any other storage failure returns 503 "Artwork is temporarily unavailable. Try again shortly."

- [ ] **Step 1: Write failing tests**
  - **Migration (PGlite):**
    - it runs twice without error;
    - it needs the Phase 2 migration first (apply both);
    - an invalid `kind` and an oversize `data` are rejected;
    - deleting the collection removes its images;
    - no grants go to `anon` or `authenticated`.
  - **`checkImage`:**
    - JPEG bytes `FF D8 FF E0` with `image/jpeg` pass;
    - WebP bytes `RIFF....WEBP` with `image/webp` pass;
    - PNG bytes `89 50 4E 47` give 415;
    - JPEG bytes labelled `image/webp` give 415;
    - 1,048,577 bytes give 413.
  - **Store:**
    - `saveArtwork` for an unknown collection returns `null` and writes nothing;
    - `listArtworkVersions` never selects `data`.
  - **Route:**
    - a viewer gets 403 and the store isn't called;
    - an admin PUT of PNG bytes gives 415 and the store isn't called;
    - a valid PUT gives 200 `{version}`;
    - a missing table gives 503 with the migration message.
- [ ] **Step 2: Run** `node --test tests/my-content-artwork.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** with message `Store collection posters and wallpapers`.

### Task 3: Signed artwork URLs, serving, and the listing

**Files:**
- Create:
  - `modules/my-content/artwork-urls.ts`
  - `app/api/v1/my-content/images/[collectionId]/[kind]/[version]/route.ts` (GET)
- Modify:
  - `proxy.ts` (let `GET`/`HEAD` on `^/api/v1/my-content/images/[0-9a-f-]{36}/(poster|wallpaper)/\d{1,15}$` with a `sig` parameter through without a session, like `downloadHandoff`)
  - `modules/my-content/library.ts`
- Test: `tests/my-content-artwork-urls.test.mjs` (new), plus extend `tests/my-content-library.test.mjs`.

**Interfaces:**
- Consumes `listArtworkVersions` and `readArtwork` from Task 2, and `imageUrl` from Task 1.
- Produces:
  - `export async function signedArtworkUrl(collectionId: string, kind: ArtworkKind, version: number): Promise<string>`: a relative URL.
  - `export async function verifyArtworkSignature(collectionId: string, kind: ArtworkKind, version: number, sig: string): Promise<boolean>`: compares in constant time.
  - `MyContentCollection` gains `posterUrl: string | null` and `wallpaperUrl: string | null`, resolved by the Global Constraints fallbacks. For admins only it also gains `artwork: { poster: boolean; wallpaper: boolean }`.
  - `loadMyContent` reads artwork versions in parallel with the collections. An artwork `CollectionStorageError` leaves collections working with thumbnail fallbacks and sets `artworkNeedsMigration` (boolean) on the result.
  - The GET route:
    1. verifies the signature first; a failure returns 404 with no database read;
    2. checks the Cache API (`caches.open("novi-my-content-art-v1")`);
    3. calls `readArtwork`, which must return the same `version`, or the route returns 404;
    4. responds with the bytes, the stored content type, `immutable` caching and `x-content-type-options: nosniff`, and stores the response in the cache with `waitUntil` when it is available.

- [ ] **Step 1: Write failing tests**
  - **Signing:**
    - a round trip verifies;
    - changing `kind`, `version` or `collectionId`, or using another `NOVI_SERVER_ID`, makes the signature fail;
    - the URL never contains the encryption key.
  - **Route:** a bad signature gives 404 and the `readArtwork` stub records no call. A good one gives 200 with `cache-control: public, max-age=31536000, immutable`.
  - **Listing:**
    - with a poster version only, `wallpaperUrl` equals `posterUrl`;
    - with neither, both equal the first item's `imageUrl`;
    - with no items and no artwork, both are `null`;
    - a viewer response has no `artwork` key;
    - an artwork storage failure with `missingTable: true` gives `artworkNeedsMigration: true` while the collections still list.
  - **Proxy:** a source assertion that `proxy.ts` contains the image path regex and requires `sig`.
- [ ] **Step 2: Run** `node --test tests/my-content-artwork-urls.test.mjs tests/my-content-library.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** with message `Serve collection artwork from signed URLs`.

### Task 4: Web pages (collections grid, collection page, all content, editor artwork)

**Files:**
- Create:
  - `app/my-content/all/page.tsx`
  - `app/my-content/collections/[id]/page.tsx`
  - `app/my-content/collection-page.tsx` (client)
  - `app/my-content/all-content.tsx` (client)
  - `app/my-content/artwork-upload.ts` (browser resize and encode)
- Modify:
  - `app/my-content/my-content-library.tsx` (becomes the collections grid)
  - `app/my-content/collection-editor.tsx` (artwork slots)
  - `app/my-content/collection-requests.ts`
  - `app/my-content/my-content-model.ts`
  - `app/my-content/my-content.module.css`
- Test: extend `tests/my-content-page.test.mjs`.

**Interfaces:**
- Consumes `GET /api/v1/my-content` (Task 3 shape) and the PUT and DELETE artwork route (Task 2).
- Produces, in `my-content-model.ts`:
  - `export function fitWithin(width: number, height: number, maxWidth: number, maxHeight: number): { width: number; height: number }`: never enlarges and rounds to whole pixels.
  - `export const ARTWORK_LIMITS = { poster: [800, 1200], wallpaper: [1920, 1080] } as const`
- Produces, in `artwork-upload.ts`: `export async function prepareArtwork(file: File, kind: ArtworkKind): Promise<Blob>`.
  - It decodes the file with `createImageBitmap` and draws it on a canvas sized by `fitWithin`.
  - It encodes with `canvas.toBlob(..., "image/webp", 0.82)`, falling back to JPEG at 0.85 when the result isn't `image/webp`.
  - It retries at quality minus 0.15 (at most twice) while the result is over 1,048,576 bytes.
- `collection-requests.ts` adds:
  - `uploadArtworkRequest(id, kind, blob)`: a PUT with the blob's type as `Content-Type`;
  - `removeArtworkRequest(id, kind)`.
- **Pages:**
  - `/my-content` (the existing page):
    - a poster grid using 2:3 cards with `posterUrl` (or a title tile), each linking to `/my-content/collections/<id>`;
    - a **View all content** link to `/my-content/all`;
    - for admins on desktop, **New collection**, plus **Move earlier** and **Move later** under each card;
    - with no collections: "No collections yet." plus the link.
  - `/my-content/all`: the Phase 1 grid, with video cards that show `imageUrl` (`object-fit: cover`) and fall back to the title tile on error.
  - `/my-content/collections/[id]`:
    - a hero with the `wallpaperUrl` backdrop and a dark gradient, plus the name and description;
    - episode cards for the items;
    - for admins on desktop, **Edit** (the editor) and **Delete** (confirm, then go to `/my-content`);
    - when the ID isn't among the loaded collections, or the collection is empty for a member: "This collection isn't available." with a link to My Content.
  - **Editor:**
    - **Poster** and **Wallpaper** slots that show the current URL, with **Upload**, **Replace** and **Remove**, active only while editing an existing collection;
    - when `artworkNeedsMigration` is true, the slots say "Artwork needs the database update."
- Both new pages require sign-in, redirecting to `/login?returnTo=` with the encoded path, like `app/my-content/page.tsx`.

- [ ] **Step 1: Write failing tests**
  - **`fitWithin`:**
    - `(4000, 3000, 1920, 1080)` gives `{1440,1080}`;
    - `(600, 900, 800, 1200)` gives `{600,900}` (never enlarged);
    - `(3000, 6000, 800, 1200)` gives `{600,1200}`.
  - **Source checks:**
    - the two new page files redirect with `returnTo=%2Fmy-content%2Fall` and with the collection path;
    - `collection-page.tsx` contains "This collection isn't available.";
    - `my-content-library.tsx` links `/my-content/all` with the text "View all content";
    - the editor contains "Artwork needs the database update.";
    - `artwork-upload.ts` uses `"image/webp", 0.82`.
- [ ] **Step 2: Run** `node --test tests/my-content-page.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx tsc --noEmit -p .` and the test. Expected: clean and PASS.
- [ ] **Step 5: Commit** with message `Add collection pages, poster grid and artwork uploads`.

### Task 5: TV collections grid and collection page

**Files:**
- Modify:
  - `installer/webos/standalone/launcher.js`
  - `installer/webos/standalone/launcher.css`
  - `scripts/build-webos.mjs` (0.6.36)
- Test: extend `tests/webos-my-content.test.mjs`.

**Interfaces:**
- Consumes the Task 3 response. The relative `posterUrl` and `wallpaperUrl` are resolved against `origin`. Thumbnails are absolute.
- **The My Content view:**
  - a grid of poster cards (`art full-poster`, padding-top 150%) with `posterUrl`;
  - after them, a **View all content** button card.
- **Selecting a collection** calls `openMyContentPage(collection, opener)`:
  - it reuses `playlist-page` (the dialog, title, grid and back button);
  - it sets `playlist-page-art` to the `wallpaperUrl` through `image()`;
  - it renders the items as `custom-art` cards with `imageUrl` through `appendCardImage`;
  - each card opens `player.openCustom`.
- **View all content** opens the same page titled "All content" with every item and no art.
- **Back** and closing restore focus to the opener, as `openPlaylistPage` does.

- [ ] **Step 1: Write failing tests**
  - Source assertions in `loadMyContent` and `openMyContentPage`:
    - it uses `full-poster` for collection cards;
    - it shows "View all content";
    - it calls `image("playlist-page-art", ` with the wallpaper;
    - it calls `player.openCustom(`;
    - it calls `appendCardImage` or `posterButton` with `imageUrl`.
  - The build version is `0.6.36`.
- [ ] **Step 2: Run** `node --test tests/webos-my-content.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** in ES5 style.
- [ ] **Step 4: Run** `npm test` and `npm run build:webos -- standalone`. Expected: all pass, and the 0.6.36 IPK builds.
- [ ] **Step 5: Commit** with message `Show My Content collections and artwork on the TV`.

### Task 6: Release

- [ ] **Docs:** mark the artwork design implemented, update `CHANGELOG.md` (the artwork migration and TV 0.6.36), and index the plan in `docs/README.md`.
- [ ] Run `npm test`. Expected: all pass.
- [ ] Commit, push, and verify the remote SHA.
- [ ] **Stop and ask the owner to run** `202611140002_custom_collection_images.sql`, showing what it adds. Deploy to preview with `npm run deploy:cloud -- preview` after they confirm, and report the upload and smoke results separately.
