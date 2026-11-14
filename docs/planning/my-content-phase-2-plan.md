# My Content Phase 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Administrators group My Content videos into ordered collections on desktop. Everyone sees the collections as rows on desktop, mobile and TV.

**Architecture:** One additive Supabase table, `novi_custom_collections`. It is scoped by `NOVI_SERVER_ID` and holds each collection's ordered items as JSON. A server module validates and stores collections through the service-role client. `GET /api/v1/my-content` resolves collection items against the live AirLock listing from Phase 1. Admin-only routes create, edit, reorder and delete collections. When the table is unavailable, My Content still works and shows only "All saved videos".

**Tech Stack:** Supabase (supabase-js, service role), Next.js app router on vinext, Cloudflare Workers, `node --test`, the ES5 webOS standalone client.

**Spec:** [my-content-design.md](my-content-design.md) (Phase 2). It builds on the [Phase 1 plan](my-content-phase-1-plan.md).

## Global Constraints

- **Migration:** one file, `supabase/migrations/202611140001_custom_collections.sql`. It is additive only and alters no existing object. Grants go to `service_role` only and RLS is enabled. Claude writes it; the owner reviews and runs it manually.
- **Columns:**
  - `id uuid` primary key
  - `server_id text not null`
  - `name text`, 1–120 characters after trimming
  - `description text`, at most 1,000 characters
  - `position integer`
  - `items jsonb`, at most 500 items
  - `created_by uuid`
  - `updated_at timestamptz`
- **Item shape:** `{ kind: "web", id: <int ≥ 1>, fileId: <int ≥ 0>, title?: <1–200 chars> }`. Items are unique by `kind:id:fileId`.
- **Limit:** at most 100 collections per server.
- **Scope:** collections are read and written only for the deployment's `NOVI_SERVER_ID`. Preview and production never see each other's.
- **Access:**
  - Viewing needs a signed-in household member.
  - Every write needs `isAdmin`, and returns 403 otherwise.
  - Desktop shows the editing controls to admins only. They are hidden below 700 px, and the TV has none.
- **Missing videos:** items whose web download is no longer listed are hidden from viewers. Admins see them counted as missing.
- **Fallback:** if collection storage fails (for example, the migration hasn't run), `GET /api/v1/my-content` still returns `items` with `collections: []` and `collectionsAvailable: false`.
- **Subrequests:** each request makes at most 3 Supabase calls. Reordering swaps two rows, which is 2 updates plus 1 read.
- **TV app:** version 0.6.34 → 0.6.35 in `scripts/build-webos.mjs`.
- **Line endings:** keep each file's existing endings, CRLF or LF.

## Review Focus

1. **The migration has not been run.** The tab still lists videos. Admins see "Collections need the database update." instead of an error page. *Task 2 test.*
2. **A non-admin posts to a write route**, including a household member using a TV token. The answer is 403, and nothing is written. *Task 3 test.*
3. **A collection references a video that was released from AirLock.** Viewers never see a broken card. The admin editor shows it as missing and allows removing it. *Task 2 and Task 4 tests.*
4. **Oversized or malformed edits:**
   - 501 items
   - a duplicate item
   - `kind: "torrent"`
   - a 121-character name
   - a non-array `items`

   Each is rejected with 400 before any database call. *Task 1 test.*
5. **Moving the first collection up, or the last one down.** It is a no-op returning 200, with no write and no position collision. *Task 3 test.*

---

### Task 1: Migration and collection store

**Files:**
- Create:
  - `supabase/migrations/202611140001_custom_collections.sql`
  - `modules/my-content/collections.ts`
- Test: `tests/my-content-collections.test.mjs` (new)

**Interfaces:**
- Produces, in `modules/my-content/collections.ts`:
  - `export interface CollectionItemRef { kind: "web"; id: number; fileId: number; title?: string }`
  - `export interface CustomCollection { id: string; name: string; description: string; position: number; items: CollectionItemRef[]; updatedAt: string }`
  - `export class CollectionStorageError extends Error`: `status = 503`, `code = "collection_storage_unavailable"`.
  - `export class CollectionInputError extends Error`: `status = 400`, `code = "invalid_collection"`.
  - `export function parseCollectionInput(value: unknown, partial: boolean): { name?: string; description?: string; items?: CollectionItemRef[] }`:
    - Trims names and descriptions, and drops an empty item title.
    - Throws `CollectionInputError` with a readable message.
    - When `partial` is false, `name` is required.
  - `export async function listCollections(): Promise<CustomCollection[]>`: ordered by `position`, then `name`.
  - `export async function createCollection(input: { name: string; description?: string }, createdBy: string): Promise<CustomCollection>`:
    - The new position is one more than the current highest position (`max + 1`).
    - Throws `CollectionInputError("You can have up to 100 collections.")` at the cap.
  - `export async function updateCollection(id: string, input: { name?: string; description?: string; items?: CollectionItemRef[] }): Promise<CustomCollection | null>`: returns `null` when the ID is unknown for this server.
  - `export async function deleteCollection(id: string): Promise<boolean>`
  - `export async function moveCollection(id: string, direction: "up" | "down"): Promise<CustomCollection[] | null>`:
    - Swaps positions with the neighbour.
    - At either end it changes nothing and returns the list.
    - It returns `null` when the ID is unknown.
- The client is built like `catalogConnection()`: `cloudConfigurationConnection()` plus `createClient(...)`. Any Supabase or connection failure becomes `CollectionStorageError`.

- [ ] **Step 1: Write failing tests**

  These stub `globalThis.fetch` for a fake Supabase origin, with the environment set like `tests/server-configuration.test.mjs`.

  **`parseCollectionInput`:**
  - It accepts `{ name: "  Kids  ", items: [{ kind: "web", id: 1, fileId: 0, title: "" }] }` and returns name `"Kids"`, with the item's title dropped.
  - It rejects each of these with `CollectionInputError`:
    - a name longer than 120 characters
    - a missing name when not partial
    - a 1,001-character description
    - 501 items
    - a duplicate `{web,1,0}`
    - `kind: "torrent"`
    - `id: 0`
    - `fileId: -1`
    - a 201-character title
    - `items: "x"`

  **`listCollections`:** the request path is `/rest/v1/novi_custom_collections` with `server_id=eq.<NOVI_SERVER_ID>`, and rows map to `CustomCollection`.

  **`createCollection`:**
  - The insert body has `server_id`, `position` (highest existing plus one) and `created_by`.
  - With 100 existing rows it rejects with "up to 100", without inserting.

  **`moveCollection`:**
  - With positions 0, 1, 2, moving the middle collection up writes exactly two updates: the target to 0 and the neighbour to 1.
  - Moving the first collection up makes no write.

  **Storage failure:** a 404 `relation does not exist` response makes `listCollections` reject with `CollectionStorageError`. The message carries no upstream text.

- [ ] **Step 2: Run** `node --test tests/my-content-collections.test.mjs`. Expected: FAIL, because the module is not found.

- [ ] **Step 3: Implement.** Write the migration first (the SQL in the design doc, completed):
  - `create table if not exists`
  - `check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 500)`
  - the length checks on `name` and `description`
  - `server_id` check `~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'`
  - `unique (server_id, id)` is implied by the primary key, plus an index on `(server_id, position)`
  - `enable row level security`
  - `revoke all ... from public, anon, authenticated`
  - `grant select, insert, update, delete ... to service_role`
  - wrapped in `begin; … commit;`

  Then the module.

- [ ] **Step 4: Run** the test. Expected: PASS.

- [ ] **Step 5: Commit** with message `Store My Content collections`.

### Task 2: Collections in the My Content listing

**Files:**
- Modify:
  - `modules/my-content/library.ts`
  - `app/api/v1/my-content/route.ts`
  - `app/api/v1/tv/standalone/handler.ts` (the `my-content` section)
- Test: extend `tests/my-content-library.test.mjs` and `tests/hosted-tv.test.mjs`.

**Interfaces:**
- Consumes `listCollections`, `CustomCollection` and `CollectionStorageError` from Task 1.
- Produces:
  - `export interface MyContentCollection { id: string; name: string; description: string; items: MyContentItem[]; missing: Array<{ id: string; title: string | null }> }`. An item's `title` override replaces the listing title.
  - `export function resolveCollections(collections: CustomCollection[], items: MyContentItem[], admin: boolean): MyContentCollection[]`:
    - Items keep collection order.
    - `missing` is filled only for admins and is empty otherwise.
    - A collection is not dropped when it is empty.
  - `export async function loadMyContent(admin: boolean): Promise<{ items: MyContentItem[]; collections: MyContentCollection[]; collectionsAvailable: boolean }>`:
    - The listing and the collections load in parallel.
    - A `CollectionStorageError` gives `collections: []` and `collectionsAvailable: false`.
    - A TorBox failure still throws, as in Phase 1.
  - `GET /api/v1/my-content` and the TV `my-content` section return `loadMyContent(isAdmin(user))`.

- [ ] **Step 1: Write failing tests**

  **`resolveCollections`:**
  - Collection items `[web:2:0 (title "Party"), web:9:0 (gone), web:1:0]` against listing items `web:1:0` and `web:2:0` give items `["web:2:0" titled "Party", "web:1:0"]`.
  - `missing` is `[{ id: "web:9:0", title: null }]` for an admin and `[]` for a viewer.

  **`loadMyContent` fallback:**
  - With collections throwing `CollectionStorageError`, the result has `collectionsAvailable: false` and still includes `items`.
  - With TorBox throwing, it rejects.

  **Routes:** the route test (vm) and the TV handler test get the new response shape and pass `admin` from the user role.

- [ ] **Step 2: Run** `node --test tests/my-content-library.test.mjs tests/hosted-tv.test.mjs`. Expected: FAIL.

- [ ] **Step 3: Implement.** `loadMyContent` imports `listCollections` lazily (`await import("./collections.ts")`) so the Phase 1 tests and the TV harness stub maps stay small. Otherwise, add the stub.

- [ ] **Step 4: Run** the tests. Expected: PASS.

- [ ] **Step 5: Commit** with message `Show collections in My Content`.

### Task 3: Admin collection routes

**Files:**
- Create:
  - `app/api/v1/my-content/collections/route.ts` (POST create)
  - `app/api/v1/my-content/collections/[id]/route.ts` (PATCH, DELETE)
  - `app/api/v1/my-content/collections/[id]/move/route.ts` (POST `{ direction }`)
- Test: `tests/my-content-collection-routes.test.mjs` (new)

**Interfaces:**
- Consumes the Task 1 functions and errors.
- Each route:
  - checks `getNoviUser` (401 when signed out), then `isAdmin` (403 "Only administrators can manage My Content collections."), before reading the body;
  - accepts a collection `id` matching the UUID regex, and returns 404 otherwise.
- Responses:

  | Route | Success | Other |
  |---|---|---|
  | POST | 201 `{ collection }` | |
  | PATCH | 200 `{ collection }` | 404 when the ID is unknown |
  | DELETE | 204 | 404 when the ID is unknown |
  | move | 200 `{ collections }` | 400 unless `direction` is `up` or `down` |

- Error mapping: `CollectionInputError` gives 400 with its message. `CollectionStorageError` gives 503 "Collections need the database update. Ask the owner to run the My Content migration."
- Responses use `problemFor("My Content collection error")` and `NO_STORE`.

- [ ] **Step 1: Write failing tests** (vm compile with stubs, like `tests/my-content-library.test.mjs`)
  - A viewer gets 403 on all four routes, and the store stubs record no call.
  - Signed out gets 401.
  - An admin POST with `{name:"Kids"}` gives 201, and `createCollection` receives the user ID.
  - A malformed body gives 400, and the store is not called.
  - PATCH with an unknown ID gives 404.
  - Move with `direction:"sideways"` gives 400.
  - Move at the edge gives 200, with the store's unchanged list.
  - `CollectionStorageError` gives 503 with the migration message.

- [ ] **Step 2: Run** `node --test tests/my-content-collection-routes.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** with message `Add admin routes for My Content collections`.

### Task 4: Desktop and mobile collections UI

**Files:**
- Create:
  - `app/my-content/collection-editor.tsx` (client dialog)
  - `app/my-content/collection-requests.ts` (fetch helpers)
- Modify:
  - `app/my-content/my-content-library.tsx`
  - `app/my-content/my-content.module.css`
  - `app/my-content/my-content-model.ts`
- Test: extend `tests/my-content-page.test.mjs`.

**Interfaces:**
- Consumes `GET /api/v1/my-content` (Task 2) and the Task 3 routes.
- Produces, in `my-content-model.ts`:
  - `export function editorItems(collection: MyContentCollection, all: MyContentItem[]): Array<{ id: string; title: string; missing: boolean }>`: the editor rows in collection order, including missing items.
  - `export function toItemRefs(rows: Array<{ id: string; title: string; customTitle?: string }>): CollectionItemRef[]`: parses `web:<id>:<file>` IDs and keeps `title` only when a custom title is set.
- Page layout:
  1. Each collection is a horizontal row with a heading and its description, showing the same cards as Phase 1.
  2. An "All saved videos" grid follows (the Phase 1 grid).
- Admin controls, at 700 px or wider, admins only:
  - a "New collection" button in the heading;
  - on each collection heading: Edit, Move up, Move down and Delete (Delete asks for confirmation with `window.confirm`).
- The Edit dialog has:
  - name and description fields;
  - an ordered item list with up, down, remove and an optional custom-title input on each row (missing rows say "No longer in AirLock" and only allow remove);
  - an "Add videos" list of saved videos not already in the collection, each with an Add button;
  - Save, which sends a PATCH with the full `{ name, description, items }`.
- After any write the list reloads.
- When `collectionsAvailable` is false, admins see the notice "Collections need the database update. Ask the owner to run the My Content migration." Viewers see nothing extra.

- [ ] **Step 1: Write failing tests**
  - `editorItems`: order is kept, missing rows get `missing: true`, and a missing item's title falls back to `"Missing video"`.
  - `toItemRefs`: rows `web:2:0` (custom title "Party") and `web:1:3` give `[{kind:"web",id:2,fileId:0,title:"Party"},{kind:"web",id:1,fileId:3}]`.
  - Source checks:
    - `my-content-library.tsx` renders the editing controls only when `isAdmin(account)`;
    - the CSS hides `.adminControls` under `max-width:700px`;
    - the migration notice string appears.

- [ ] **Step 2: Run** `node --test tests/my-content-page.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** Use the existing `use-modal-dialog.ts` for the dialog, if it fits.
- [ ] **Step 4: Run** `npx tsc --noEmit -p .` and the test. Expected: clean and PASS.
- [ ] **Step 5: Commit** with message `Manage My Content collections on desktop`.

### Task 5: TV collection rows

**Files:**
- Modify:
  - `installer/webos/standalone/launcher.js` (`loadMyContent`)
  - `installer/webos/standalone/launcher.css` (if needed)
  - `scripts/build-webos.mjs` (0.6.35)
- Test: extend `tests/webos-my-content.test.mjs`.

**Interfaces:**
- Consumes the Task 2 response shape: `{ items, collections, collectionsAvailable }`.
- The TV view shows one rail per non-empty collection, in order, titled with the collection name. After them comes the "Saved in AirLock" grid, using the existing `custom-art` cards.
- Rows start at index 2 in display order, so up and down move between rails.
- Cards open `player.openCustom(item, button)`.
- An empty item list with no collections keeps the Phase 1 empty message.

- [ ] **Step 1: Write failing tests**
  - Source assertions:
    - `loadMyContent` iterates `data.collections`;
    - it skips collections with no items;
    - it calls `watchRail` for collection rails;
    - it calls `setRow(2 + ` with an index.
  - The build version is `0.6.35`.

- [ ] **Step 2: Run** `node --test tests/webos-my-content.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** in ES5 style.
- [ ] **Step 4: Run** `npm test` and `npm run build:webos -- standalone`. Expected: all pass, and the 0.6.35 IPK builds.
- [ ] **Step 5: Commit** with message `Show My Content collections on the TV`.

### Task 6: Release to preview (migration first)

- [ ] **Docs:**
  - In `docs/planning/my-content-design.md`, mark Phase 2 implemented.
  - Add the two deferred Phase 1 minors to `docs/planning/future-improvements.md`:
    - local-mode Novi delivery doesn't handle web keys (`modules/playback/delivery.ts`);
    - AirLock isn't re-checked after the first registration.
  - Update `CHANGELOG.md` (Phase 2, migration, TV 0.6.35).
- [ ] Run `npm test`. Expected: all pass.
- [ ] Commit, push, and verify the remote SHA.
- [ ] **Stop and ask the owner to review and run** `supabase/migrations/202611140001_custom_collections.sql`. Show the SQL and say plainly that running it changes the shared production database (additively).
- [ ] After the owner confirms it ran, run `npm run deploy:cloud -- preview` and report the upload and smoke results separately. If the owner chooses to deploy first, deploy and note that collections show the migration notice until it runs.
- [ ] Hand over the 0.6.35 IPK for the TV check.
