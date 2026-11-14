# Server-Managed Library Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Novi's split `Watch Now` / `Request` actions with one viewer-facing `Play` button, and move library retention to an admin-only, server-scheduled policy that downloads and organizes files independently of any browser or playback session.

**Architecture:** The long-running media worker gains a timer that POSTs to a new `/api/v1/acquisition/tick` route on the web app every 15 seconds. That route owns TorBox, indexers, and the acquisition state machine; the worker owns the filesystem. A new pure module renders admin-configured folder/naming templates into a validated relative path, which the web app passes to the worker on import. Retention lives in a new `retention_policies` table resolved season, then title, then a global default.

**Tech Stack:** Next.js App Router on Cloudflare Workers (vinext), D1 via `getRuntimeBindings().DB`, Drizzle schema mirror in `db/schema.ts`, Supabase auth, Node 22.13+ loopback media worker, `node --test` with `.mjs` test files.

**Spec:** `docs/archive/architecture-2026-08/specs/2026-08-24-server-managed-library-design.md`

## Global Constraints

- Node `>=22.13.0`. Tests are `node --test` `.mjs` files under `tests/`, run by `npm test` (which builds first).
- Test files may `import` a `.ts` module directly, but **only if that module uses erasable-only TypeScript**. No `enum`, no constructor parameter properties (`constructor(readonly x: T)`). Every pure module added by this plan must stay erasable so it can be unit tested. Existing classes such as `AcquisitionError` use parameter properties, so never import those modules from a test.
- Schema changes go in **both** `modules/persistence.ts` (`CREATE TABLE IF NOT EXISTS`, the runtime source of truth) and `db/schema.ts` (the Drizzle mirror). Never write a destructive migration.
- All new API routes return RFC7807 problem documents on error, matching the `problem(status, code, detail)` helper already used in every route under `app/api/v1/`.
- Secrets and provider configuration are server-only and are never returned to the browser.
- Existing tests must keep passing. Run `npm test` before every commit.
- Repository style is dense, single-line functions. Match the surrounding file rather than reformatting it.
- The working tree already carries unrelated uncommitted changes on this branch. Stage only the files each task names; never `git add -A`.

---

### Task 1: Admin role predicate

**Files:**
- Create: `modules/accounts/roles.ts`
- Modify: `modules/accounts/model.ts:1`
- Test: `tests/accounts-roles.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces: `type AccountRole = "owner" | "admin" | "member"`; `isAdmin(user: { role: AccountRole } | null | undefined): boolean`; `normalizeRole(value: unknown): AccountRole`.

- [ ] **Step 1: Write the failing test**

Create `tests/accounts-roles.test.mjs`:

```javascript
import assert from "node:assert/strict";
import { test } from "node:test";
import { isAdmin, normalizeRole } from "../modules/accounts/roles.ts";

test("owners and admins are administrators, members are not", () => {
  assert.equal(isAdmin({ role: "owner" }), true);
  assert.equal(isAdmin({ role: "admin" }), true);
  assert.equal(isAdmin({ role: "member" }), false);
});

test("a missing user is never an administrator", () => {
  assert.equal(isAdmin(null), false);
  assert.equal(isAdmin(undefined), false);
});

test("unknown stored roles fall back to the least privileged role", () => {
  assert.equal(normalizeRole("admin"), "admin");
  assert.equal(normalizeRole("owner"), "owner");
  assert.equal(normalizeRole("member"), "member");
  assert.equal(normalizeRole("superuser"), "member");
  assert.equal(normalizeRole(undefined), "member");
  assert.equal(normalizeRole(42), "member");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/accounts-roles.test.mjs`

Expected: FAIL, cannot find module `../modules/accounts/roles.ts`.

- [ ] **Step 3: Write minimal implementation**

Create `modules/accounts/roles.ts`:

```typescript
export type AccountRole = "owner" | "admin" | "member";

/** Every privileged check in Novi goes through this one predicate. */
export function isAdmin(user: { role: AccountRole } | null | undefined) {
  return user?.role === "owner" || user?.role === "admin";
}

export function normalizeRole(value: unknown): AccountRole {
  return value === "owner" || value === "admin" ? value : "member";
}
```

In `modules/accounts/model.ts`, replace the local `AccountRole` declaration with a re-export so there is exactly one definition:

```typescript
export type { AccountRole } from "./roles";
```

Leave `UserAccount` and `DEFAULT_ACCOUNT` unchanged.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/accounts-roles.test.mjs`

Expected: PASS, 3 tests.

Run: `npm run lint`

Expected: no new errors.

- [ ] **Step 5: Commit**

```bash
git add modules/accounts/roles.ts modules/accounts/model.ts tests/accounts-roles.test.mjs
git commit -m "feat: add an admin account role predicate"
```

---

### Task 2: Read and grant the admin role

**Files:**
- Modify: `modules/accounts/roles.ts` (add `roleForClaims`)
- Modify: `modules/accounts/supabase-server.ts:6` (the `NoviUser` interface) and `:28-44` (`getNoviUser`)
- Modify: `modules/accounts/enrollment.ts` (`listServerUsers`; add `setUserRole`)
- Modify: `app/api/v1/auth/users/route.ts` (add `PATCH`)
- Modify: `app/settings/invite-settings.tsx`
- Test: `tests/accounts-roles.test.mjs`

**Interfaces:**
- Consumes: `isAdmin`, `normalizeRole`, `AccountRole` from Task 1.
- Produces: `roleForClaims(email: string, appMetadata: Record<string, unknown>, ownerEmail: string | null): AccountRole`; `NoviUser.role: AccountRole`; `setUserRole(userId: string, role: "admin" | "member"): Promise<{ id: string; role: "admin" | "member" }>`; `PATCH /api/v1/auth/users` accepting `{ userId: string, role: "admin" | "member" }`.

- [ ] **Step 1: Write the failing test**

Append to `tests/accounts-roles.test.mjs` (and add `roleForClaims` to the existing import at the top of the file):

```javascript
test("the configured owner email is always the owner, whatever metadata says", () => {
  assert.equal(roleForClaims("owner@example.com", { novi_role: "member" }, "owner@example.com"), "owner");
});

test("a granted admin keeps admin, and everyone else is a member", () => {
  assert.equal(roleForClaims("a@example.com", { novi_role: "admin" }, "owner@example.com"), "admin");
  assert.equal(roleForClaims("b@example.com", { novi_role: "member" }, "owner@example.com"), "member");
  assert.equal(roleForClaims("c@example.com", {}, "owner@example.com"), "member");
});

test("nobody but the configured owner can claim the owner role through metadata", () => {
  assert.equal(roleForClaims("attacker@example.com", { novi_role: "owner" }, "owner@example.com"), "admin");
});

test("without a configured owner email nobody is silently promoted to owner", () => {
  assert.equal(roleForClaims("a@example.com", { novi_role: "owner" }, null), "admin");
  assert.equal(roleForClaims("a@example.com", {}, null), "member");
});
```

The `attacker` assertion is deliberate. A stored `owner` role on a non-owner email resolves to the highest role that email may legitimately hold, which is `admin`. It must never resolve to `owner`, because `owner` is what gates user administration.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/accounts-roles.test.mjs`

Expected: FAIL, `roleForClaims` is not exported.

- [ ] **Step 3: Write minimal implementation**

Add to `modules/accounts/roles.ts`:

```typescript
/**
 * Resolve the role for a signed-in identity. The configured owner email always
 * wins so a server cannot lock its operator out, and a stored `owner` role on
 * any other email is capped at `admin` so metadata alone can never grant user
 * administration.
 */
export function roleForClaims(email: string, appMetadata: Record<string, unknown>, ownerEmail: string | null): AccountRole {
  if (ownerEmail && email.toLowerCase() === ownerEmail.toLowerCase()) return "owner";
  return normalizeRole(appMetadata.novi_role) === "member" ? "member" : "admin";
}
```

In `modules/accounts/supabase-server.ts`:
- Import `roleForClaims` and `type AccountRole` from `./roles`.
- Change the `NoviUser` interface field to `role: AccountRole`.
- In `getNoviUser`, keep the existing `owner` and `invited` access gate exactly as written (an `owner` email must still bypass the invite check), and change only the returned role expression from `owner ? "owner" : "member"` to `roleForClaims(email, app, configuration.ownerEmail)`.

In `modules/accounts/enrollment.ts`:
- Import `roleForClaims`.
- In `listServerUsers`, replace `role: user.email?.toLowerCase() === auth.ownerEmail ? "owner" as const : "member" as const` with `role: roleForClaims(user.email || "", user.app_metadata || {}, auth.ownerEmail)`.
- Replace the final sort comparator with a rank-based one so admins sort between owner and member:

```typescript
.sort((left, right) => rank(left.role) - rank(right.role) || left.email.localeCompare(right.email));
```

and add, next to the other helpers at the bottom of the file:

```typescript
function rank(role: "owner" | "admin" | "member") { return role === "owner" ? 0 : role === "admin" ? 1 : 2; }
```

- Add `setUserRole`:

```typescript
export async function setUserRole(userId: string, role: "admin" | "member") {
  const auth = getSupabaseAuthConfiguration(); const admin = createSupabaseAdminClient();
  if (!auth.configured || !admin) throw new EnrollmentError("Supabase user administration is unavailable.", 503, "supabase_unavailable");
  const found = await admin.auth.admin.getUserById(userId);
  if (found.error || !found.data.user) throw new EnrollmentError("That user does not exist on this server.", 404, "user_not_found");
  const user = found.data.user;
  if ((user.email || "").toLowerCase() === auth.ownerEmail) throw new EnrollmentError("The server owner's role cannot be changed.", 409, "owner_role_immutable");
  if (user.app_metadata?.novi_server_id !== auth.serverId || user.app_metadata?.novi_access !== true) throw new EnrollmentError("That user does not have access to this server.", 404, "user_not_found");
  const updated = await admin.auth.admin.updateUserById(userId, { app_metadata: { ...user.app_metadata, novi_role: role } });
  if (updated.error) throw new EnrollmentError("Novi could not change this user's role.");
  return { id: userId, role };
}
```

In `app/api/v1/auth/users/route.ts`, add `setUserRole` to the existing import and append:

```typescript
export async function PATCH(request: Request) {
  const actor = await getNoviUser(); if (!actor) return problem(401, "authentication_required", "Sign in to change user roles."); if (actor.role !== "owner") return problem(403, "owner_required", "Only the server owner can change user roles.");
  let value: unknown; try { value = await request.json(); } catch { return problem(400, "invalid_request", "A JSON request body is required."); }
  const item = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const userId = typeof item.userId === "string" ? item.userId : "";
  const role = item.role === "admin" || item.role === "member" ? item.role : null;
  if (!/^[0-9a-f-]{36}$/i.test(userId) || !role) return problem(400, "invalid_role_change", "A valid user ID and role are required.");
  if (userId === actor.id) return problem(409, "owner_role_immutable", "You cannot change your own role.");
  try { return Response.json(await setUserRole(userId, role), { headers: { "cache-control": "private, no-store" } }); }
  catch (error) { return error instanceof EnrollmentError ? problem(error.status, error.code, error.message) : problem(502, "role_change_failed", "Novi could not change this user's role."); }
}
```

In `app/settings/invite-settings.tsx`:
- Widen every `role: "owner" | "member"` annotation (the `user` prop type and the `users` state type) to `role: "owner" | "admin" | "member"`.
- Add the handler:

```tsx
async function changeRole(userId: string, role: "admin" | "member") {
  const response = await fetch("/api/v1/auth/users", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId, role }) });
  const result = await response.json() as { detail?: string };
  setMessage(response.ok ? `Role updated to ${role}.` : result.detail || "The role change failed.");
  if (response.ok) { const refreshed = await fetch("/api/v1/auth/users", { cache: "no-store" }); if (refreshed.ok) setUsers((await refreshed.json() as { users: typeof users }).users); }
}
```

- The current user list renders each member as a single `disabled` `<button>`. A disabled button cannot contain a clickable control, so wrap each row: keep the existing disabled profile button, and place the role button as its sibling inside a new `<div className={styles.accountRow}>`. Render the role button only when the viewer is the owner and the row is not the owner:

```tsx
{user.role === "owner" && member.role !== "owner" ? <button type="button" onClick={() => void changeRole(member.id, member.role === "admin" ? "member" : "admin")}>{member.role === "admin" ? "Revoke admin" : "Make admin"}</button> : null}
```

- Add an `.accountRow` rule to `app/settings/settings.module.css` laying the row out as `display: flex; align-items: center; gap: 12px;` with the profile button taking `flex: 1`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/accounts-roles.test.mjs`

Expected: PASS, 7 tests.

Run: `npm test`

Expected: PASS, including `tests/rendered-html.test.mjs`, which proves the app still builds and renders.

- [ ] **Step 5: Commit**

```bash
git add modules/accounts/roles.ts modules/accounts/supabase-server.ts modules/accounts/enrollment.ts app/api/v1/auth/users/route.ts app/settings/invite-settings.tsx app/settings/settings.module.css tests/accounts-roles.test.mjs
git commit -m "feat: let the owner grant the admin role"
```

---

### Task 3: Library path template engine

**Files:**
- Create: `modules/library/layout.ts`
- Test: `tests/library-layout.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `type LibraryMediaType = "movie" | "series" | "audiobook"`
  - `interface LayoutRule { folder: string; template: string }`
  - `type LibraryLayout = Record<LibraryMediaType, LayoutRule>`
  - `const DEFAULT_LIBRARY_LAYOUT: LibraryLayout`
  - `interface LayoutRecord { mediaType: LibraryMediaType; title: string; year?: string | null; season?: number | null; episode?: number | null; episodeTitle?: string | null; tvdbId?: number | null; imdbId?: string | null; author?: string | null; sourceFileName: string }`
  - `renderLibraryPath(layout: LibraryLayout, record: LayoutRecord): string` returning a relative POSIX path, throwing `LayoutError` when the result is unusable
  - `validateLayout(value: unknown): LibraryLayout` throwing `LayoutError` with a human-readable reason
  - `class LayoutError extends Error` carrying `status: number` and `code: string` assigned in the constructor body, never as parameter properties, so the module stays erasable

- [ ] **Step 1: Write the failing test**

Create `tests/library-layout.test.mjs`:

```javascript
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_LIBRARY_LAYOUT, LayoutError, renderLibraryPath, validateLayout } from "../modules/library/layout.ts";

const movie = { mediaType: "movie", title: "Dune", year: "2021", tvdbId: 1, sourceFileName: "Dune.2021.2160p.mkv" };
const episode = { mediaType: "series", title: "Severance", year: "2022", season: 2, episode: 7, episodeTitle: "Chikhai Bardo", tvdbId: 2, sourceFileName: "sev.s02e07.MKV" };

test("a movie renders into a human-readable folder and file", () => {
  assert.equal(renderLibraryPath(DEFAULT_LIBRARY_LAYOUT, movie), "movies/Dune (2021)/Dune (2021).mkv");
});

test("an episode zero-pads season and episode numbers", () => {
  assert.equal(renderLibraryPath(DEFAULT_LIBRARY_LAYOUT, episode), "tv/Severance (2022)/Season 02/Severance - S02E07 - Chikhai Bardo.mkv");
});

test("the source extension is lowercased, and defaults when absent", () => {
  assert.match(renderLibraryPath(DEFAULT_LIBRARY_LAYOUT, { ...movie, sourceFileName: "Dune.MKV" }), /\.mkv$/);
  assert.match(renderLibraryPath(DEFAULT_LIBRARY_LAYOUT, { ...movie, sourceFileName: "noextension" }), /\.bin$/);
});

test("separators inside a token value cannot create new directories", () => {
  const path = renderLibraryPath(DEFAULT_LIBRARY_LAYOUT, { ...movie, title: "A/B\\C" });
  assert.equal(path.split("/").length, 3);
  assert.match(path, /A-B-C/);
});

test("traversal inside a token value cannot escape the library", () => {
  const path = renderLibraryPath(DEFAULT_LIBRARY_LAYOUT, { ...movie, title: "../../etc/passwd" });
  assert.ok(!path.split("/").includes(".."));
  assert.ok(path.startsWith("movies/"));
});

test("a template whose every token is unknown produces no usable name", () => {
  const layout = { ...DEFAULT_LIBRARY_LAYOUT, movie: { folder: "movies", template: "{Nope}/{Nope}" } };
  assert.throws(() => renderLibraryPath(layout, movie), LayoutError);
});

test("a windows reserved device name is given a safe suffix", () => {
  const layout = { ...DEFAULT_LIBRARY_LAYOUT, movie: { folder: "movies", template: "{Title}/{Title}{ext}" } };
  assert.equal(renderLibraryPath(layout, { ...movie, title: "CON" }), "movies/CON_/CON_.mkv");
});

test("an over-long segment is clamped to 200 characters", () => {
  const path = renderLibraryPath(DEFAULT_LIBRARY_LAYOUT, { ...movie, title: "x".repeat(400) });
  for (const segment of path.split("/")) assert.ok(segment.length <= 200, `segment too long: ${segment.length}`);
});

test("an unknown token renders empty rather than leaking its source text", () => {
  const layout = { ...DEFAULT_LIBRARY_LAYOUT, movie: { folder: "movies", template: "{Title}{Nope}{ext}" } };
  assert.equal(renderLibraryPath(layout, movie), "movies/Dune.mkv");
});

test("validateLayout rejects an absolute or escaping folder", () => {
  assert.throws(() => validateLayout({ ...DEFAULT_LIBRARY_LAYOUT, movie: { folder: "/etc", template: "{Title}{ext}" } }), LayoutError);
  assert.throws(() => validateLayout({ ...DEFAULT_LIBRARY_LAYOUT, movie: { folder: "../out", template: "{Title}{ext}" } }), LayoutError);
});

test("validateLayout rejects a template deeper than eight segments", () => {
  assert.throws(() => validateLayout({ ...DEFAULT_LIBRARY_LAYOUT, movie: { folder: "movies", template: "a/b/c/d/e/f/g/h/i/{Title}{ext}" } }), LayoutError);
});

test("validateLayout rejects an empty template and a missing media type", () => {
  assert.throws(() => validateLayout({ ...DEFAULT_LIBRARY_LAYOUT, movie: { folder: "movies", template: "" } }), LayoutError);
  assert.throws(() => validateLayout({ movie: DEFAULT_LIBRARY_LAYOUT.movie }), LayoutError);
});

test("validateLayout returns the defaults unchanged", () => {
  assert.deepEqual(validateLayout(DEFAULT_LIBRARY_LAYOUT), DEFAULT_LIBRARY_LAYOUT);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/library-layout.test.mjs`

Expected: FAIL, cannot find module `../modules/library/layout.ts`.

- [ ] **Step 3: Write minimal implementation**

Create `modules/library/layout.ts`. Note the two character classes written with escapes: `CONTROL` matches control characters and `ILLEGAL` matches characters Windows forbids in a name. Write them exactly as shown.

```typescript
export type LibraryMediaType = "movie" | "series" | "audiobook";
export interface LayoutRule { folder: string; template: string }
export type LibraryLayout = Record<LibraryMediaType, LayoutRule>;

export interface LayoutRecord {
  mediaType: LibraryMediaType; title: string; year?: string | null; season?: number | null; episode?: number | null;
  episodeTitle?: string | null; tvdbId?: number | null; imdbId?: string | null; author?: string | null; sourceFileName: string;
}

export class LayoutError extends Error {
  status: number; code: string;
  constructor(message: string, status = 422, code = "invalid_library_layout") { super(message); this.name = "LayoutError"; this.status = status; this.code = code; }
}

export const DEFAULT_LIBRARY_LAYOUT: LibraryLayout = {
  movie: { folder: "movies", template: "{Title} ({Year})/{Title} ({Year}){ext}" },
  series: { folder: "tv", template: "{Title} ({Year})/Season {Season:00}/{Title} - S{Season:00}E{Episode:00} - {EpisodeTitle}{ext}" },
  audiobook: { folder: "audiobooks", template: "{Author}/{Title}/{Title}{ext}" },
};

const MEDIA_TYPES: LibraryMediaType[] = ["movie", "series", "audiobook"];
const CONTROL = /[\x00-\x1f\x7f]/g;
const ILLEGAL = /[<>:"|?*]/g;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_SEGMENT = 200;
const MAX_DEPTH = 8;

/** Render one library record into a relative POSIX path under its media-type folder. */
export function renderLibraryPath(layout: LibraryLayout, record: LayoutRecord) {
  const rule = layout?.[record.mediaType];
  if (!rule) throw new LayoutError(`No library layout is configured for ${record.mediaType}.`);
  const rendered = substitute(rule.template, tokens(record));
  const segments = [...splitSegments(rule.folder), ...splitSegments(rendered)].map(safeSegment).filter(Boolean);
  if (segments.length < 2) throw new LayoutError("The library layout must produce at least a folder and a file name.");
  if (segments.length > MAX_DEPTH) throw new LayoutError(`The library layout may not be deeper than ${MAX_DEPTH} segments.`);
  return segments.join("/");
}

/** Validate an admin-supplied layout document before it is ever stored or used. */
export function validateLayout(value: unknown): LibraryLayout {
  const document = value && typeof value === "object" ? value as Record<string, unknown> : null;
  if (!document) throw new LayoutError("A library layout document is required.");
  const layout = {} as LibraryLayout;
  for (const mediaType of MEDIA_TYPES) {
    const rule = document[mediaType] && typeof document[mediaType] === "object" ? document[mediaType] as Record<string, unknown> : null;
    if (!rule) throw new LayoutError(`A layout rule for ${mediaType} is required.`);
    const folder = typeof rule.folder === "string" ? rule.folder.trim() : "";
    const template = typeof rule.template === "string" ? rule.template.trim() : "";
    if (!folder || !template) throw new LayoutError(`The ${mediaType} layout needs both a folder and a file template.`);
    if (/^[/\\]/.test(folder)) throw new LayoutError(`The ${mediaType} folder must be relative to the library root.`);
    const segments = [...splitSegments(folder), ...splitSegments(template)];
    if (segments.some((segment) => segment === "." || segment === "..")) throw new LayoutError(`The ${mediaType} layout may not contain "." or ".." segments.`);
    if (segments.length > MAX_DEPTH) throw new LayoutError(`The ${mediaType} layout may not be deeper than ${MAX_DEPTH} segments.`);
    layout[mediaType] = { folder, template };
  }
  for (const sample of SAMPLES) renderLibraryPath(layout, sample);
  return layout;
}

/** Fixed records used to prove a layout renders before it is accepted, and to drive the Settings preview. */
export const SAMPLES: LayoutRecord[] = [
  { mediaType: "movie", title: "Dune", year: "2021", tvdbId: 370504, imdbId: "tt1160419", sourceFileName: "Dune.2021.2160p.mkv" },
  { mediaType: "series", title: "Severance", year: "2022", season: 2, episode: 7, episodeTitle: "Chikhai Bardo", tvdbId: 371980, sourceFileName: "severance.s02e07.mkv" },
  { mediaType: "audiobook", title: "Project Hail Mary", year: "2021", author: "Andy Weir", sourceFileName: "phm.m4b" },
];

function tokens(record: LayoutRecord): Record<string, string> {
  return {
    title: record.title || "", year: record.year || "", season: numeric(record.season), episode: numeric(record.episode),
    episodetitle: record.episodeTitle || "", tvdbid: numeric(record.tvdbId), imdbid: record.imdbId || "",
    author: record.author || "", ext: extensionOf(record.sourceFileName),
  };
}

/**
 * Substitute tokens, sanitizing each value as it lands rather than sanitizing
 * the finished string. A value can then never contribute path structure: the
 * template alone decides the shape of the path.
 */
function substitute(template: string, values: Record<string, string>) {
  return template.replace(/\{([A-Za-z]+)(?::(0+))?\}/g, (_match, name: string, pad: string | undefined) => {
    const key = name.toLowerCase();
    if (!(key in values)) return "";
    const raw = values[key];
    if (key === "ext") return raw;
    const padded = pad && /^\d+$/.test(raw) ? raw.padStart(pad.length, "0") : raw;
    return padded.replace(/[/\\]/g, "-").replace(CONTROL, "");
  });
}

function splitSegments(value: string) { return value.split(/[/\\]+/).map((segment) => segment.trim()).filter(Boolean); }

function safeSegment(segment: string) {
  const cleaned = segment.replace(CONTROL, "").replace(ILLEGAL, "-").replace(/\s+/g, " ").replace(/^[.\s]+/, "").replace(/[.\s]+$/, "").trim();
  if (!cleaned || cleaned === "." || cleaned === "..") return "";
  const guarded = RESERVED.test(cleaned.split(".")[0]) ? `${cleaned}_` : cleaned;
  return guarded.length > MAX_SEGMENT ? guarded.slice(0, MAX_SEGMENT).trim() : guarded;
}

function numeric(value: number | null | undefined) { return typeof value === "number" && Number.isFinite(value) ? String(value) : ""; }
function extensionOf(fileName: string) { const match = /\.([A-Za-z0-9]{1,8})$/.exec(fileName || ""); return match ? `.${match[1].toLowerCase()}` : ".bin"; }
```

Note the ordering subtlety in `safeSegment`: the reserved-name suffix is applied after trimming, and `CON_` is not itself reserved, so a `{Title}/{Title}{ext}` template on the title `CON` yields `movies/CON_/CON_.mkv`. If a rendered value in a test differs from the expectation, correct the **test expectation** to the real rendered path. Never weaken `safeSegment` to satisfy a test.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/library-layout.test.mjs`

Expected: PASS, 13 tests.

- [ ] **Step 5: Commit**

```bash
git add modules/library/layout.ts tests/library-layout.test.mjs
git commit -m "feat: render library paths from admin templates"
```

---

### Task 4: Server settings storage and the layout API

**Files:**
- Create: `modules/library/settings.ts`
- Create: `app/api/v1/library/layout/route.ts`
- Create: `app/settings/library-settings.tsx`
- Modify: `modules/persistence.ts` (add `server_settings`)
- Modify: `db/schema.ts`
- Modify: `app/settings/page.tsx`
- Modify: `app/settings/settings.module.css`
- Test: `tests/library-settings.test.mjs`

**Interfaces:**
- Consumes: `LibraryLayout`, `DEFAULT_LIBRARY_LAYOUT`, `SAMPLES`, `validateLayout`, `renderLibraryPath`, `LayoutError` (Task 3); `isAdmin` (Task 1).
- Produces:
  - `interface LibrarySettings { layout: LibraryLayout; keepDefault: "none" | "all"; concurrency: number }`
  - `parseLibrarySettings(rows: Record<string, string>): LibrarySettings` (pure)
  - `normalizeConcurrency(value: unknown): number` (pure, clamps to 1..8, defaults 2)
  - `getLibrarySettings(): Promise<LibrarySettings>`
  - `saveLibrarySettings(input: unknown): Promise<LibrarySettings>`
  - `GET` and `PUT /api/v1/library/layout`

- [ ] **Step 1: Write the failing test**

Create `tests/library-settings.test.mjs`:

```javascript
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_LIBRARY_LAYOUT } from "../modules/library/layout.ts";
import { normalizeConcurrency, parseLibrarySettings } from "../modules/library/settings.ts";

test("an empty settings table yields safe defaults", () => {
  const settings = parseLibrarySettings({});
  assert.deepEqual(settings.layout, DEFAULT_LIBRARY_LAYOUT);
  assert.equal(settings.keepDefault, "none");
  assert.equal(settings.concurrency, 2);
});

test("stored values override the defaults", () => {
  const layout = { ...DEFAULT_LIBRARY_LAYOUT, movie: { folder: "films", template: "{Title}/{Title}{ext}" } };
  const settings = parseLibrarySettings({ library_layout: JSON.stringify(layout), library_keep_default: "all", library_concurrency: "5" });
  assert.equal(settings.layout.movie.folder, "films");
  assert.equal(settings.keepDefault, "all");
  assert.equal(settings.concurrency, 5);
});

test("corrupt stored settings fall back to defaults instead of breaking the server", () => {
  const settings = parseLibrarySettings({ library_layout: "{not json", library_keep_default: "sometimes", library_concurrency: "banana" });
  assert.deepEqual(settings.layout, DEFAULT_LIBRARY_LAYOUT);
  assert.equal(settings.keepDefault, "none");
  assert.equal(settings.concurrency, 2);
});

test("a stored layout that no longer validates falls back to defaults", () => {
  const settings = parseLibrarySettings({ library_layout: JSON.stringify({ movie: { folder: "/etc", template: "{Title}{ext}" } }) });
  assert.deepEqual(settings.layout, DEFAULT_LIBRARY_LAYOUT);
});

test("concurrency is clamped to a range one machine can survive", () => {
  assert.equal(normalizeConcurrency(0), 1);
  assert.equal(normalizeConcurrency(1), 1);
  assert.equal(normalizeConcurrency(8), 8);
  assert.equal(normalizeConcurrency(99), 8);
  assert.equal(normalizeConcurrency(2.7), 2);
  assert.equal(normalizeConcurrency(undefined), 2);
  assert.equal(normalizeConcurrency("3"), 3);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/library-settings.test.mjs`

Expected: FAIL, cannot find module `../modules/library/settings.ts`.

- [ ] **Step 3: Write minimal implementation**

Create `modules/library/settings.ts`:

```typescript
import { getRuntimeBindings } from "../runtime";
import { ensureNoviSchema } from "../persistence";
import { DEFAULT_LIBRARY_LAYOUT, LayoutError, validateLayout, type LibraryLayout } from "./layout";

export interface LibrarySettings { layout: LibraryLayout; keepDefault: "none" | "all"; concurrency: number }

export function normalizeConcurrency(value: unknown) {
  const parsed = typeof value === "string" ? Number(value) : typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(parsed)) return 2;
  return Math.min(8, Math.max(1, Math.trunc(parsed)));
}

/** Turn stored rows into settings, preferring safe defaults over throwing. */
export function parseLibrarySettings(rows: Record<string, string>): LibrarySettings {
  let layout = DEFAULT_LIBRARY_LAYOUT;
  try { if (rows.library_layout) layout = validateLayout(JSON.parse(rows.library_layout)); } catch { layout = DEFAULT_LIBRARY_LAYOUT; }
  return { layout, keepDefault: rows.library_keep_default === "all" ? "all" : "none", concurrency: rows.library_concurrency ? normalizeConcurrency(rows.library_concurrency) : 2 };
}

export async function getLibrarySettings(): Promise<LibrarySettings> {
  const database = getRuntimeBindings().DB;
  if (!database) return parseLibrarySettings({});
  await ensureNoviSchema(database);
  const result = await database.prepare("SELECT key, value FROM server_settings WHERE key IN ('library_layout', 'library_keep_default', 'library_concurrency')").all<{ key: string; value: string }>();
  return parseLibrarySettings(Object.fromEntries(result.results.map((row) => [row.key, row.value])));
}

export async function saveLibrarySettings(input: unknown): Promise<LibrarySettings> {
  const database = getRuntimeBindings().DB;
  if (!database) throw new LayoutError("Server settings storage is unavailable.", 503, "settings_storage_unavailable");
  const item = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const layout = validateLayout(item.layout);
  const keepDefault = item.keepDefault === "all" ? "all" : "none";
  const concurrency = normalizeConcurrency(item.concurrency);
  await ensureNoviSchema(database);
  const now = new Date().toISOString();
  const upsert = (key: string, value: string) => database.prepare("INSERT INTO server_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(key, value, now);
  await database.batch([upsert("library_layout", JSON.stringify(layout)), upsert("library_keep_default", keepDefault), upsert("library_concurrency", String(concurrency))]);
  return { layout, keepDefault, concurrency };
}
```

In `modules/persistence.ts`, add one statement to the `database.batch([...])` array:

```typescript
database.prepare("CREATE TABLE IF NOT EXISTS server_settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL)"),
```

In `db/schema.ts`, add the Drizzle mirror:

```typescript
export const serverSettings = sqliteTable("server_settings", {
  key: text("key").primaryKey(), value: text("value").notNull(), updatedAt: text("updated_at").notNull(),
});
```

Create `app/api/v1/library/layout/route.ts`:

```typescript
import { LayoutError } from "@/modules/library/layout";
import { getLibrarySettings, saveLibrarySettings } from "@/modules/library/settings";
import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";

export async function GET() {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to read the library layout.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can read the library layout.");
  return Response.json(await getLibrarySettings(), { headers: { "cache-control": "private, no-store" } });
}

export async function PUT(request: Request) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to change the library layout.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can change the library layout.");
  let value: unknown; try { value = await request.json(); } catch { return problem(400, "invalid_request", "A JSON layout document is required."); }
  try { return Response.json(await saveLibrarySettings(value), { headers: { "cache-control": "private, no-store" } }); }
  catch (error) { return error instanceof LayoutError ? problem(error.status, error.code, error.message) : problem(502, "layout_save_failed", "Novi could not save the library layout."); }
}

function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Library layout error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
```

Create `app/settings/library-settings.tsx`, a client component (`"use client"`) that:
- On mount (inside `requestAnimationFrame`, matching the pattern in `app/settings/account-settings.tsx:12`) fetches `GET /api/v1/library/layout` into state typed as `LibrarySettings`.
- Renders, for each of `movie`, `series`, `audiobook`: a labeled folder text input, a labeled template text input, and a preview line.
- Computes each preview locally with `renderLibraryPath(current, SAMPLES[index])` inside a `try/catch`, showing `error.message` in place of the path when it throws. This is what lets an admin see a mistake before saving.
- Renders a `keepDefault` `<select>` with options `none` ("Keep nothing unless marked") and `all` ("Keep everything played"), and a `concurrency` `<input type="number" min={1} max={8} />`.
- Renders under the audiobook row: `Audiobook rules are stored for future use. Novi does not acquire audiobooks yet.`
- On submit, `PUT`s `{ layout, keepDefault, concurrency }` and replaces state with the response, or shows `detail` from a problem document in an `aria-live="polite"` paragraph.
- Renders a token legend: `{Title} {Year} {Season} {Episode} {EpisodeTitle} {TvdbId} {ImdbId} {Author} {ext}` with the note `Add :00 to a number token to zero-pad it, for example {Season:00}.`

In `app/settings/page.tsx`:
- Import `LibrarySettings` from `./library-settings` and `isAdmin` from `@/modules/accounts/roles`.
- Add `<a href="#library">Library</a>` to the header `<nav>`, between the TorBox and Storage links.
- Add a section between `#torbox` and `#storage`, gated on admin:

```tsx
{isAdmin(user) ? <section className={styles.section} id="library"><div className={styles.heading}><div><p>Library organization</p><h2>Folders and naming</h2></div><span>Novi renames and files every kept download using these templates. Viewers never see this.</span></div><LibrarySettings /></section> : null}
```

Add whatever `settings.module.css` rules the new controls need, following the existing `.storageCard` and `.accountPanel` conventions.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/library-settings.test.mjs`

Expected: PASS, 5 tests.

Run: `npm test`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add modules/library/settings.ts modules/persistence.ts db/schema.ts app/api/v1/library/layout/route.ts app/settings/library-settings.tsx app/settings/page.tsx app/settings/settings.module.css tests/library-settings.test.mjs
git commit -m "feat: let admins configure library folders and naming"
```

---

### Task 5: Retention policy storage and resolution

**Files:**
- Create: `modules/library/retention.ts`
- Create: `app/api/v1/library/retention/route.ts`
- Modify: `modules/persistence.ts` (add `retention_policies`)
- Modify: `db/schema.ts`
- Test: `tests/retention-policy.test.mjs`

**Interfaces:**
- Consumes: `getLibrarySettings` (Task 4); `isAdmin` (Task 1).
- Produces:
  - `interface RetentionPolicy { id: string; tvdbId: number; mediaType: "movie" | "series"; scope: "title" | "season"; seasonNumber: number | null; keep: boolean; title: string; year: string | null; imdbId: string | null }`
  - `resolveRetention(policies: RetentionPolicy[], target: { seasonNumber?: number | null }, keepDefault: "none" | "all"): boolean` (pure)
  - `listRetentionPolicies(tvdbId: number, mediaType: "movie" | "series"): Promise<RetentionPolicy[]>`
  - `setRetentionPolicy(input: RetentionInput, actorId: string): Promise<RetentionPolicy>`
  - `GET` and `PUT /api/v1/library/retention`

- [ ] **Step 1: Write the failing test**

Create `tests/retention-policy.test.mjs`:

```javascript
import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveRetention } from "../modules/library/retention.ts";

const title = { id: "1", tvdbId: 9, mediaType: "series", scope: "title", seasonNumber: null, keep: true, title: "Show", year: null, imdbId: null };
const seasonOff = { id: "2", tvdbId: 9, mediaType: "series", scope: "season", seasonNumber: 2, keep: false, title: "Show", year: null, imdbId: null };
const seasonOn = { id: "3", tvdbId: 9, mediaType: "series", scope: "season", seasonNumber: 3, keep: true, title: "Show", year: null, imdbId: null };

test("with no policy at all the global default decides", () => {
  assert.equal(resolveRetention([], { seasonNumber: 1 }, "none"), false);
  assert.equal(resolveRetention([], { seasonNumber: 1 }, "all"), true);
});

test("a title policy applies to every season that has no policy of its own", () => {
  assert.equal(resolveRetention([title], { seasonNumber: 1 }, "none"), true);
  assert.equal(resolveRetention([title], { seasonNumber: 5 }, "none"), true);
});

test("a season policy overrides the title policy in both directions", () => {
  assert.equal(resolveRetention([title, seasonOff], { seasonNumber: 2 }, "none"), false);
  assert.equal(resolveRetention([seasonOn], { seasonNumber: 3 }, "none"), true);
});

test("a season policy does not leak onto other seasons", () => {
  assert.equal(resolveRetention([seasonOff], { seasonNumber: 4 }, "none"), false);
  assert.equal(resolveRetention([seasonOn], { seasonNumber: 4 }, "none"), false);
});

test("a movie has no season, so the title policy is the whole answer", () => {
  const movie = { ...title, mediaType: "movie", scope: "title" };
  assert.equal(resolveRetention([movie], {}, "none"), true);
  assert.equal(resolveRetention([{ ...movie, keep: false }], {}, "all"), false);
});

test("season zero is a real season and is not confused with no season", () => {
  const specials = { ...seasonOn, seasonNumber: 0, keep: false };
  assert.equal(resolveRetention([title, specials], { seasonNumber: 0 }, "none"), false);
  assert.equal(resolveRetention([title, specials], { seasonNumber: 1 }, "none"), true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/retention-policy.test.mjs`

Expected: FAIL, cannot find module `../modules/library/retention.ts`.

- [ ] **Step 3: Write minimal implementation**

Create `modules/library/retention.ts`:

```typescript
import { getRuntimeBindings } from "../runtime";
import { ensureNoviSchema } from "../persistence";

export interface RetentionPolicy {
  id: string; tvdbId: number; mediaType: "movie" | "series"; scope: "title" | "season";
  seasonNumber: number | null; keep: boolean; title: string; year: string | null; imdbId: string | null;
}

export interface RetentionInput {
  tvdbId: number; mediaType: "movie" | "series"; scope: "title" | "season"; seasonNumber: number | null;
  keep: boolean; title: string; year: string | null; imdbId: string | null;
}

export class RetentionError extends Error {
  status: number; code: string;
  constructor(message: string, status = 400, code = "invalid_retention") { super(message); this.name = "RetentionError"; this.status = status; this.code = code; }
}

/**
 * Decide whether one target should live on the server. Most specific wins:
 * a season policy beats a title policy, which beats the global default.
 */
export function resolveRetention(policies: RetentionPolicy[], target: { seasonNumber?: number | null }, keepDefault: "none" | "all") {
  const season = typeof target.seasonNumber === "number" ? target.seasonNumber : null;
  if (season !== null) {
    const seasonPolicy = policies.find((policy) => policy.scope === "season" && policy.seasonNumber === season);
    if (seasonPolicy) return seasonPolicy.keep;
  }
  const titlePolicy = policies.find((policy) => policy.scope === "title");
  if (titlePolicy) return titlePolicy.keep;
  return keepDefault === "all";
}

export async function listRetentionPolicies(tvdbId: number, mediaType: "movie" | "series"): Promise<RetentionPolicy[]> {
  const database = getRuntimeBindings().DB;
  if (!database) return [];
  await ensureNoviSchema(database);
  const result = await database.prepare("SELECT id, tvdb_id AS tvdbId, media_type AS mediaType, scope, season_number AS seasonNumber, keep, title, year, imdb_id AS imdbId FROM retention_policies WHERE tvdb_id = ? AND media_type = ?").bind(tvdbId, mediaType).all<Record<string, unknown>>();
  return result.results.map((row) => ({ ...row, keep: row.keep === 1, seasonNumber: row.seasonNumber === null ? null : Number(row.seasonNumber) } as RetentionPolicy));
}

export async function setRetentionPolicy(input: RetentionInput, actorId: string): Promise<RetentionPolicy> {
  const database = getRuntimeBindings().DB;
  if (!database) throw new RetentionError("Retention storage is unavailable.", 503, "retention_storage_unavailable");
  if (input.scope === "season" && input.seasonNumber === null) throw new RetentionError("A season policy needs a season number.");
  if (input.scope === "title" && input.seasonNumber !== null) throw new RetentionError("A title policy may not carry a season number.");
  await ensureNoviSchema(database);
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  await database.prepare("INSERT INTO retention_policies (id, tvdb_id, media_type, scope, season_number, keep, title, year, imdb_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(tvdb_id, media_type, scope, ifnull(season_number, -1)) DO UPDATE SET keep = excluded.keep, title = excluded.title, year = excluded.year, imdb_id = excluded.imdb_id, created_by = excluded.created_by, updated_at = excluded.updated_at")
    .bind(id, input.tvdbId, input.mediaType, input.scope, input.seasonNumber, input.keep ? 1 : 0, input.title, input.year, input.imdbId, actorId, now, now).run();
  const stored = await listRetentionPolicies(input.tvdbId, input.mediaType);
  const match = stored.find((policy) => policy.scope === input.scope && policy.seasonNumber === input.seasonNumber);
  if (!match) throw new RetentionError("The retention policy could not be stored.", 502, "retention_write_failed");
  return match;
}
```

In `modules/persistence.ts`, add to the batch:

```typescript
database.prepare("CREATE TABLE IF NOT EXISTS retention_policies (id TEXT PRIMARY KEY NOT NULL, tvdb_id INTEGER NOT NULL, media_type TEXT NOT NULL, scope TEXT NOT NULL, season_number INTEGER, keep INTEGER NOT NULL, title TEXT NOT NULL, year TEXT, imdb_id TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"),
database.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_retention_policies_target ON retention_policies (tvdb_id, media_type, scope, ifnull(season_number, -1))"),
database.prepare("CREATE INDEX IF NOT EXISTS idx_retention_policies_keep ON retention_policies (keep)"),
```

The `ON CONFLICT(...)` clause in `setRetentionPolicy` targets that partial expression index, so the index statement must come before any write. Both live in the same `ensureNoviSchema` batch, so ordering within the array is sufficient.

In `db/schema.ts`, add the Drizzle mirror:

```typescript
export const retentionPolicies = sqliteTable("retention_policies", {
  id: text("id").primaryKey(), tvdbId: integer("tvdb_id").notNull(), mediaType: text("media_type").notNull(), scope: text("scope").notNull(), seasonNumber: integer("season_number"), keep: integer("keep", { mode: "boolean" }).notNull(), title: text("title").notNull(), year: text("year"), imdbId: text("imdb_id"), createdBy: text("created_by").notNull(), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [index("idx_retention_policies_keep").on(table.keep)]);
```

Create `app/api/v1/library/retention/route.ts` with `GET` (query params `tvdbId`, `mediaType`; returns `{ policies, keepDefault, assets }` where `assets` is the result of `SELECT id, scope, state FROM media_assets WHERE tvdb_id = ? AND media_type = ?`) and `PUT` (body validated into `RetentionInput`). Both gate on `isAdmin(await getNoviUser())`, returning 401 when unauthenticated and 403 otherwise. `PUT` calls `setRetentionPolicy`, then, when `keep` is true, calls `enqueueRetention(policy)` from Task 7 — until Task 7 lands, `PUT` stores the policy only, and Task 7 adds the enqueue call. Follow the `problem()` helper shape used by the layout route.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/retention-policy.test.mjs`

Expected: PASS, 6 tests.

Run: `npm test`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add modules/library/retention.ts modules/persistence.ts db/schema.ts app/api/v1/library/retention/route.ts tests/retention-policy.test.mjs
git commit -m "feat: store and resolve library retention policies"
```

---

### Task 6: Worker accepts rendered paths and deletes assets

**Files:**
- Modify: `services/media-worker.mjs` (`createImport`, `loadJob`, add a `DELETE /v1/assets/:id` route and `safeRelativePath`)
- Modify: `modules/library/client.ts` (`import` signature; add `deleteAsset`)
- Test: `tests/media-worker-library.test.mjs`

**Interfaces:**
- Consumes: nothing from earlier tasks (the worker never imports web-app modules).
- Produces:
  - `POST /v1/import/jobs` additionally accepts `relativePath: string` and prefers it over the legacy derivation
  - `DELETE /v1/assets/:id` returning 204
  - `LocalLibraryClient.import(input: { id, sourceUrl, mediaType, tvdbId, fileName, relativePath })`
  - `LocalLibraryClient.deleteAsset(assetId: string): Promise<void>`
  - exported-for-test `safeRelativePath(value, root)` returning an absolute path or `null`

- [ ] **Step 1: Write the failing test**

Create `tests/media-worker-library.test.mjs`. Because `services/media-worker.mjs` starts a server on import, extract the pure helper into `services/library-path.mjs` and test that:

```javascript
import assert from "node:assert/strict";
import { test } from "node:test";
import { resolve } from "node:path";
import { safeRelativePath } from "../services/library-path.mjs";

const root = resolve("/srv/novi");

test("a rendered relative path resolves under the library root", () => {
  assert.equal(safeRelativePath("movies/Dune (2021)/Dune (2021).mkv", root), resolve(root, "movies/Dune (2021)/Dune (2021).mkv"));
});

test("traversal is refused even though the web app already validated it", () => {
  assert.equal(safeRelativePath("../../etc/passwd", root), null);
  assert.equal(safeRelativePath("movies/../../etc/passwd", root), null);
});

test("an absolute path is refused", () => {
  assert.equal(safeRelativePath("/etc/passwd", root), null);
});

test("an empty or non-string path is refused", () => {
  assert.equal(safeRelativePath("", root), null);
  assert.equal(safeRelativePath(null, root), null);
  assert.equal(safeRelativePath(42, root), null);
});

test("a path that merely shares a prefix with the root is refused", () => {
  assert.equal(safeRelativePath("../novi-other/file.mkv", root), null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/media-worker-library.test.mjs`

Expected: FAIL, cannot find module `../services/library-path.mjs`.

- [ ] **Step 3: Write minimal implementation**

Create `services/library-path.mjs`:

```javascript
import { isAbsolute, resolve, sep } from "node:path";

/**
 * Re-verify a path rendered by the web app. The worker owns the filesystem, so
 * it never trusts a caller's containment check, only its own.
 */
export function safeRelativePath(value, root) {
  if (typeof value !== "string" || !value.trim()) return null;
  if (isAbsolute(value) || /^[A-Za-z]:/.test(value)) return null;
  const target = resolve(root, value);
  const base = resolve(root);
  return target === base || target.startsWith(base + sep) ? target : null;
}
```

In `services/media-worker.mjs`:
- Import `safeRelativePath` from `./library-path.mjs`.
- In `createImport`, accept `relativePath` and prefer it, falling back to the legacy layout so an in-flight job created before this change still completes:

```javascript
const relativePath = typeof input.relativePath === "string" ? input.relativePath : null;
const target = relativePath ? safeRelativePath(relativePath, root) : join(root, mediaType, String(tvdbId), id, fileName);
if (!target) return json(response, 400, { error: "invalid_library_path" });
```

and store `relativePath` on the job object so `persist` writes it into the sidecar.
- In `loadJob`, prefer the persisted `relativePath` and keep the legacy derivation as the fallback, so assets stored before this change keep resolving:

```javascript
const target = job.relativePath ? safeRelativePath(job.relativePath, root) : join(root, job.mediaType, String(job.tvdbId), job.id, job.fileName);
return { ...job, target, partial: join(staging, `${job.id}.partial`) };
```

If `safeRelativePath` returns `null` here, return `null` from `loadJob` rather than a job with a bogus target.
- `publicJob` currently strips `target` and `partial`. Leave `relativePath` in the public payload; it is useful to the admin UI and reveals nothing the admin cannot already see.
- Add the delete route, next to the existing `assetMatch` route:

```javascript
if (request.method === "DELETE" && assetMatch) return deleteAsset(response, assetMatch[1]);
```

and the handler, which removes the file, its sidecar, and now-empty parents without ever climbing out of the media-type folder:

```javascript
async function deleteAsset(response, id) {
  const job = await loadJob(id);
  if (job?.target) {
    await rm(job.target, { force: true });
    await rm(`${job.target}.novi.json`, { force: true });
    await pruneEmptyParents(dirname(job.target));
    await persist({ ...job, state: "deleted", detail: "Removed from the Novi library.", updatedAt: new Date().toISOString() });
  }
  await rm(join(staging, `${id}.partial`), { force: true });
  response.writeHead(204, { "cache-control": "no-store" });
  response.end();
}

/** Remove directories emptied by a delete, stopping before the library root. */
async function pruneEmptyParents(directory) {
  for (let current = directory; current.startsWith(root + "/") && current !== root; current = dirname(current)) {
    try { if ((await readdir(current)).length) return; await rm(current, { recursive: false, force: true }); } catch { return; }
  }
}
```

`rm` and `readdir` and `dirname` are already imported at the top of the file.

In `modules/library/client.ts`:
- Change `import` to accept and forward `relativePath`:

```typescript
async import(input: { id: string; sourceUrl: URL; mediaType: "series" | "movie"; tvdbId: number; fileName: string; relativePath: string }) { return this.json<LocalImportJob>("/v1/import/jobs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...input, sourceUrl: input.sourceUrl.toString() }) }); }
```

- Add:

```typescript
async deleteAsset(assetId: string) {
  const response = await this.fetch(`/v1/assets/${encodeURIComponent(assetId)}`, { method: "DELETE" });
  if (!response.ok && response.status !== 204 && response.status !== 404) throw new LocalLibraryError("The stored asset could not be removed.", response.status, "asset_delete_failed");
}
```

- Add `"deleted"` to the `LocalImportJob["state"]` union.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/media-worker-library.test.mjs`

Expected: PASS, 5 tests.

Run: `npm test`

Expected: PASS, including the existing `tests/media-worker-playback.test.mjs`.

- [ ] **Step 5: Commit**

```bash
git add services/library-path.mjs services/media-worker.mjs modules/library/client.ts tests/media-worker-library.test.mjs
git commit -m "feat: store library files at admin-defined paths and allow deletion"
```

---

### Task 7: Server-side acquisition queue and the tick route

**Files:**
- Modify: `modules/persistence.ts` (add `attempts` and `next_attempt_at` to `acquisitions`)
- Modify: `db/schema.ts`
- Create: `modules/acquisition/queue.ts`
- Create: `app/api/v1/acquisition/tick/route.ts`
- Modify: `modules/acquisition/service.ts` (`progressLibraryRequest` renders the layout path; add `enqueueRetention`)
- Modify: `app/api/v1/library/retention/route.ts` (call `enqueueRetention` on `keep: true`)
- Delete: `app/api/v1/acquisition/requests/route.ts`
- Test: `tests/acquisition-queue.test.mjs`

**Interfaces:**
- Consumes: `getLibrarySettings` (Task 4); `listRetentionPolicies`, `RetentionPolicy` (Task 5); `renderLibraryPath` (Task 3); `LocalLibraryClient.import` with `relativePath` (Task 6).
- Produces:
  - `nextAttemptAt(attempts: number, now: number): string | null` (pure) — 1, 5, 15 minute backoff; `null` after the third failure
  - `selectRunnable(rows: QueueRow[], concurrency: number, now: number): QueueRow[]` (pure)
  - `enqueueRetention(policy: RetentionPolicy): Promise<{ enqueued: number }>`
  - `runAcquisitionTick(): Promise<{ reconciled: number; advanced: number; active: number; failed: number }>`
  - `POST /api/v1/acquisition/tick`

- [ ] **Step 1: Write the failing test**

Create `tests/acquisition-queue.test.mjs`:

```javascript
import assert from "node:assert/strict";
import { test } from "node:test";
import { nextAttemptAt, selectRunnable } from "../modules/acquisition/queue.ts";

const now = Date.parse("2026-08-24T12:00:00.000Z");

test("backoff grows through one, five, and fifteen minutes", () => {
  assert.equal(nextAttemptAt(1, now), new Date(now + 60_000).toISOString());
  assert.equal(nextAttemptAt(2, now), new Date(now + 300_000).toISOString());
  assert.equal(nextAttemptAt(3, now), new Date(now + 900_000).toISOString());
});

test("a fourth failure parks the acquisition instead of retrying forever", () => {
  assert.equal(nextAttemptAt(4, now), null);
  assert.equal(nextAttemptAt(9, now), null);
});

test("the concurrency limit caps how many acquisitions run at once", () => {
  const rows = [
    { id: "a", state: "importing", next_attempt_at: null },
    { id: "b", state: "importing", next_attempt_at: null },
    { id: "c", state: "preparing", next_attempt_at: null },
  ];
  assert.deepEqual(selectRunnable(rows, 2, now).map((row) => row.id), ["a", "b"]);
});

test("spare capacity is given to waiting acquisitions", () => {
  const rows = [
    { id: "a", state: "importing", next_attempt_at: null },
    { id: "b", state: "preparing", next_attempt_at: null },
    { id: "c", state: "searching", next_attempt_at: null },
  ];
  assert.deepEqual(selectRunnable(rows, 3, now).map((row) => row.id), ["a", "b", "c"]);
});

test("an acquisition inside its backoff window is skipped", () => {
  const rows = [
    { id: "a", state: "preparing", next_attempt_at: new Date(now + 60_000).toISOString() },
    { id: "b", state: "preparing", next_attempt_at: new Date(now - 1_000).toISOString() },
  ];
  assert.deepEqual(selectRunnable(rows, 5, now).map((row) => row.id), ["b"]);
});

test("a parked acquisition is never selected", () => {
  const rows = [{ id: "a", state: "failed", next_attempt_at: null }];
  assert.deepEqual(selectRunnable(rows, 5, now), []);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/acquisition-queue.test.mjs`

Expected: FAIL, cannot find module `../modules/acquisition/queue.ts`.

- [ ] **Step 3: Write minimal implementation**

Create `modules/acquisition/queue.ts` holding **only** the pure scheduling logic, so it stays erasable and unit testable:

```typescript
export interface QueueRow { id: string; state: string; next_attempt_at: string | null }

const BACKOFF_MS = [60_000, 300_000, 900_000];
const LIVE_STATES = ["searching", "preparing", "importing"];

/** Backoff for the next attempt, or null once an acquisition has earned a rest. */
export function nextAttemptAt(attempts: number, now: number) {
  const delay = BACKOFF_MS[attempts - 1];
  return delay === undefined ? null : new Date(now + delay).toISOString();
}

/**
 * Pick the acquisitions this tick may advance. Work already in flight is
 * preferred over new work, so a burst of newly marked seasons cannot starve
 * a transfer that has already begun.
 */
export function selectRunnable(rows: QueueRow[], concurrency: number, now: number) {
  const ready = rows.filter((row) => LIVE_STATES.includes(row.state) && (!row.next_attempt_at || Date.parse(row.next_attempt_at) <= now));
  const rank = (state: string) => LIVE_STATES.indexOf(state);
  return [...ready].sort((left, right) => rank(right.state) - rank(left.state)).slice(0, Math.max(1, concurrency));
}
```

In `modules/persistence.ts`, the `acquisitions` `CREATE TABLE IF NOT EXISTS` cannot gain columns on an existing database, so add them defensively after the batch, ignoring the duplicate-column error:

```typescript
for (const column of ["ALTER TABLE acquisitions ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0", "ALTER TABLE acquisitions ADD COLUMN next_attempt_at TEXT"]) {
  try { await database.prepare(column).run(); } catch { /* The column already exists. */ }
}
```

Place this inside the `setup` promise chain, after the `batch` resolves, and add the same two columns to the `CREATE TABLE` statement so a fresh database gets them directly. Mirror both in `db/schema.ts`:

```typescript
attempts: integer("attempts").notNull().default(0), nextAttemptAt: text("next_attempt_at"),
```

In `modules/acquisition/service.ts`:
- Import `getLibrarySettings`, `renderLibraryPath`, `listRetentionPolicies`, `selectRunnable`, `nextAttemptAt`.
- In `progressLibraryRequest`, where it currently calls `new LocalLibraryClient().import({ ... })`, first render the path and pass it:

```typescript
const { layout } = await getLibrarySettings();
const scope = scopeFromQuery(row.query);
const relativePath = renderLibraryPath(layout, { mediaType: row.media_type === "series" ? "series" : "movie", title: row.title, year: yearFromRow(row), season: scope.season, episode: scope.episode, episodeTitle: null, tvdbId: row.tvdb_id, sourceFileName: file.name });
const job = await new LocalLibraryClient().import({ id, sourceUrl: source.url, mediaType: row.media_type === "series" ? "series" : "movie", tvdbId: row.tvdb_id, fileName: safePath(file.name), relativePath });
```

`yearFromRow` reads the four-digit year out of `row.title` or returns `null`; add it beside the other helpers. `acquisitions` does not currently store a year, and adding one is out of scope for this task.

- Add `enqueueRetention`, which inserts one acquisition per kept target and is safe to call repeatedly:

```typescript
export async function enqueueRetention(policy: { tvdbId: number; mediaType: "movie" | "series"; scope: "title" | "season"; seasonNumber: number | null; title: string; year: string | null; imdbId: string | null }) {
  const database = databaseBinding();
  if (!database) throw new AcquisitionError("Persistent request storage is unavailable.", 503, "request_storage_unavailable");
  await ensureNoviSchema(database);
  const scopeLabel = policy.scope === "season" ? `season ${policy.seasonNumber}` : "title";
  const suffix = policy.scope === "season" ? ` S${String(policy.seasonNumber).padStart(2, "0")}` : "";
  const query = `${policy.title}${suffix}`;
  const stored = await database.prepare("SELECT id FROM media_assets WHERE tvdb_id = ? AND media_type = ? AND scope = ? AND state = 'stored' LIMIT 1").bind(policy.tvdbId, policy.mediaType, scopeLabel).first<{ id: string }>();
  if (stored) return { enqueued: 0 };
  const live = await database.prepare("SELECT id FROM acquisitions WHERE tvdb_id = ? AND media_type = ? AND scope = ? AND mode = 'library' AND state IN ('searching', 'preparing', 'importing') LIMIT 1").bind(policy.tvdbId, policy.mediaType, scopeLabel).first<{ id: string }>();
  if (live) return { enqueued: 0 };
  const now = new Date().toISOString();
  await database.prepare("INSERT INTO acquisitions (id, tvdb_id, media_type, title, scope, query, mode, state, attempts, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'library', 'searching', 0, ?, ?)").bind(crypto.randomUUID(), policy.tvdbId, policy.mediaType, policy.title, scopeLabel, query, now, now).run();
  return { enqueued: 1 };
}
```

- Add `runAcquisitionTick`, which reconciles policies and then advances a bounded batch. Each acquisition is advanced inside its own `try/catch` so one failure cannot abort the tick:

```typescript
export async function runAcquisitionTick() {
  const database = databaseBinding();
  if (!database) return { reconciled: 0, advanced: 0, active: 0, failed: 0 };
  await ensureNoviSchema(database);
  const { concurrency } = await getLibrarySettings();
  const now = Date.now();
  let reconciled = 0;
  const kept = await database.prepare("SELECT tvdb_id AS tvdbId, media_type AS mediaType, scope, season_number AS seasonNumber, title, year, imdb_id AS imdbId FROM retention_policies WHERE keep = 1").all<Record<string, unknown>>();
  for (const policy of kept.results) {
    try { reconciled += (await enqueueRetention(policy as never)).enqueued; } catch { /* One unenqueueable policy must not stop the rest. */ }
  }
  const live = await database.prepare("SELECT id, state, next_attempt_at FROM acquisitions WHERE mode = 'library' AND state IN ('searching', 'preparing', 'importing') ORDER BY created_at ASC LIMIT 50").all<{ id: string; state: string; next_attempt_at: string | null }>();
  const runnable = selectRunnable(live.results, concurrency, now);
  let advanced = 0; let failed = 0;
  for (const row of runnable) {
    try { await progressLibraryRequest(row.id); advanced += 1; }
    catch (error) {
      failed += 1;
      const attempts = await bumpAttempts(database, row.id, error instanceof Error ? error.message : "Acquisition failed.", now);
      if (attempts === null) continue;
    }
  }
  return { reconciled, advanced, active: live.results.length, failed };
}

async function bumpAttempts(database: D1Database, id: string, detail: string, now: number) {
  const row = await database.prepare("SELECT attempts FROM acquisitions WHERE id = ?").bind(id).first<{ attempts: number }>();
  const attempts = (row?.attempts ?? 0) + 1;
  const retryAt = nextAttemptAt(attempts, now);
  await database.prepare("UPDATE acquisitions SET attempts = ?, next_attempt_at = ?, state = ?, detail = ?, updated_at = ? WHERE id = ?")
    .bind(attempts, retryAt, retryAt ? "preparing" : "failed", detail, new Date(now).toISOString(), id).run();
  return retryAt;
}
```

Create `app/api/v1/acquisition/tick/route.ts`. The route authenticates with the media worker's shared token only, performs no user lookup, and is single-flight per isolate:

```typescript
import { runAcquisitionTick } from "@/modules/acquisition/service";
import { getLocalLibraryConfiguration } from "@/modules/library/config";

let inFlight: Promise<unknown> | null = null;

export async function POST(request: Request) {
  const { token } = getLocalLibraryConfiguration();
  if (!token || request.headers.get("authorization") !== `Bearer ${token}`) return problem(401, "worker_token_required", "The acquisition tick requires the media worker token.");
  if (inFlight) return Response.json({ skipped: true }, { headers: { "cache-control": "no-store" } });
  const run = runAcquisitionTick().finally(() => { inFlight = null; });
  inFlight = run;
  try { return Response.json(await run, { headers: { "cache-control": "no-store" } }); }
  catch (error) { return problem(502, "tick_failed", error instanceof Error ? error.message : "The acquisition tick failed."); }
}

function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Acquisition tick error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store" } }); }
```

In `app/api/v1/library/retention/route.ts`, import `enqueueRetention` and call it after a successful `setRetentionPolicy` when `keep` is true, wrapped in `try/catch` so a temporarily unavailable indexer cannot fail the policy write. Return `{ policy, enqueued }`.

Delete `app/api/v1/acquisition/requests/route.ts`. Leave `app/api/v1/acquisition/requests/[requestId]/route.ts` in place so an admin can read one acquisition's status.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/acquisition-queue.test.mjs`

Expected: PASS, 6 tests.

Run: `npm test`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add modules/acquisition/queue.ts modules/acquisition/service.ts modules/persistence.ts db/schema.ts app/api/v1/acquisition/tick/route.ts app/api/v1/library/retention/route.ts tests/acquisition-queue.test.mjs
git rm app/api/v1/acquisition/requests/route.ts
git commit -m "feat: advance library acquisitions from a server-side queue"
```

---

### Task 8: The media worker drives the tick

**Files:**
- Modify: `services/media-worker.mjs` (add the tick timer)
- Modify: `.env.example`
- Modify: `README.md`

**Interfaces:**
- Consumes: `POST /api/v1/acquisition/tick` (Task 7).
- Produces: a self-scheduling timer in the worker process. No new exports.

- [ ] **Step 1: Write the failing test**

This task's deliverable is a timer against a live HTTP endpoint, which the existing `tests/media-worker-playback.test.mjs` harness does not cover. Verify it by observation instead, in Step 4. Before writing code, confirm the current behavior so the change is measurable:

Run: `grep -n "acquisition/tick" services/media-worker.mjs`

Expected: no output.

- [ ] **Step 2: Confirm the gap**

Run: `npm run dev`, then in another shell:

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://127.0.0.1:3000/api/v1/acquisition/tick -H "authorization: Bearer local-development"
```

Expected: `200`, proving the route works, while nothing calls it on a schedule. Stop `npm run dev`.

- [ ] **Step 3: Write minimal implementation**

In `services/media-worker.mjs`, after the existing `playbackCleanupTimer` block:

```javascript
const appUrl = (process.env.NOVI_APP_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
const tickMs = Number(process.env.NOVI_ACQUISITION_TICK_MS || 15_000);
let ticking = false;

/**
 * Drive the web app's acquisition queue. The worker is the only long-running
 * process Novi is guaranteed to have, so it owns the heartbeat; all TorBox and
 * indexer knowledge stays on the web side where it already lives.
 */
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const response = await fetch(`${appUrl}/api/v1/acquisition/tick`, { method: "POST", headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(Math.max(30_000, tickMs * 2)) });
    if (!response.ok) process.stderr.write(`Novi acquisition tick failed: ${response.status}\n`);
    else await response.arrayBuffer();
  } catch { /* The web app may still be starting; the next tick retries. */ }
  finally { ticking = false; }
}

const acquisitionTimer = setInterval(() => void tick(), tickMs);
acquisitionTimer.unref();
```

Add `clearInterval(acquisitionTimer);` to the existing `shutdown()` function.

Add to `.env.example`, under the media library block:

```
# The media worker drives library downloads by calling this app on a timer, so
# transfers continue with no browser open. Set NOVI_APP_URL when the web app is
# not on the default loopback port.
NOVI_APP_URL=http://127.0.0.1:3000
NOVI_ACQUISITION_TICK_MS=15000
```

In `README.md`, in the paragraph describing `npm run dev` and the media worker, add a sentence: `The worker also drives library downloads on a timer, so a title marked for retention keeps downloading after every browser is closed.`

- [ ] **Step 4: Verify the behavior**

Run `npm run dev`. Within 30 seconds the media worker should have issued at least one tick. Confirm with:

```bash
curl -s http://127.0.0.1:3000/api/v1/capabilities > /dev/null
grep -c "acquisition tick failed" <(sleep 20; echo done) || true
```

More directly: temporarily change the `catch` in `tick()` to `catch (error) { process.stderr.write(String(error) + "\n"); }`, run `npm run dev`, and confirm no errors appear and the web server logs a `POST /api/v1/acquisition/tick 200` line roughly every 15 seconds. Revert the temporary change.

Run: `npm test`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add services/media-worker.mjs .env.example README.md
git commit -m "feat: drive library downloads from the media worker timer"
```

---

### Task 9: One Play button with admin retention controls

**Files:**
- Create: `app/retention-controls.tsx`
- Modify: `app/title-actions.tsx` (remove `RequestButton`, remove the Request button from `TitleActions` and `EpisodeActions`)
- Modify: `app/title/[mediaType]/[tvdbId]/page.tsx`
- Modify: `app/acquisition-client.ts` (remove `requestLibrary`)
- Modify: `app/title/title.module.css`
- Modify: `app/api/v1/library/assets/route.ts` and create `app/api/v1/library/assets/[assetId]/route.ts` (admin delete)
- Test: covered by `tests/rendered-html.test.mjs` plus a new assertion

**Interfaces:**
- Consumes: `GET`/`PUT /api/v1/library/retention` (Task 5, Task 7); `isAdmin` (Task 1); `LocalLibraryClient.deleteAsset` (Task 6).
- Produces: `<RetentionControls title={ActionTitle} seasonNumber={number | null} />` client component; `DELETE /api/v1/library/assets/{assetId}`.

- [ ] **Step 1: Write the failing test**

Add to `tests/rendered-html.test.mjs`:

```javascript
test("the browse experience never offers a separate library request action", async () => {
  const response = await request("/");
  const html = await response.text();
  assert.doesNotMatch(html, /Request (?:series|movie|season)/i);
});
```

- [ ] **Step 2: Run test to verify it fails or already passes**

Run: `npm test -- --test-name-pattern "separate library request"`

If it already passes (the home page may not render title actions), the assertion still guards against regressions. The substantive verification for this task is Step 4's manual check on a title page.

- [ ] **Step 3: Write minimal implementation**

Create `app/retention-controls.tsx`, a client component that renders nothing at all for non-admins:

```tsx
"use client";
import { useEffect, useState } from "react";
import type { ActionTitle } from "./acquisition-client";
import styles from "./title/title.module.css";

interface Policy { scope: "title" | "season"; seasonNumber: number | null; keep: boolean }
interface Asset { id: string; scope: string; state: string }

export function RetentionControls({ title, seasonNumber = null }: { title: ActionTitle; seasonNumber?: number | null }) {
  const [allowed, setAllowed] = useState(false);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const scope = seasonNumber === null ? "title" : "season";
  const policy = policies.find((item) => item.scope === scope && item.seasonNumber === seasonNumber);
  const scopeLabel = seasonNumber === null ? "title" : `season ${seasonNumber}`;
  const asset = assets.find((item) => item.scope === scopeLabel && item.state === "stored");

  useEffect(() => { const frame = requestAnimationFrame(() => { void load(); }); return () => cancelAnimationFrame(frame); }, [title.tvdbId, title.mediaType]);

  async function load() {
    const response = await fetch(`/api/v1/library/retention?tvdbId=${title.tvdbId}&mediaType=${title.mediaType}`, { cache: "no-store" });
    if (!response.ok) return setAllowed(false);
    const payload = await response.json() as { policies: Policy[]; assets: Asset[] };
    setAllowed(true); setPolicies(payload.policies || []); setAssets(payload.assets || []);
  }

  async function toggle() {
    setBusy(true);
    const response = await fetch("/api/v1/library/retention", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ tvdbId: title.tvdbId, mediaType: title.mediaType, scope, seasonNumber, keep: !policy?.keep, title: title.name, year: title.year, imdbId: title.imdbId ?? null }) });
    const payload = await response.json() as { detail?: string; enqueued?: number };
    setMessage(response.ok ? (payload.enqueued ? "Queued for download on the server." : "Saved.") : payload.detail || "The retention change failed.");
    if (response.ok) await load();
    setBusy(false);
  }

  async function remove() {
    if (!asset || !window.confirm(`Delete the stored file for this ${scopeLabel} from the server?`)) return;
    setBusy(true);
    const response = await fetch(`/api/v1/library/assets/${asset.id}`, { method: "DELETE" });
    setMessage(response.ok ? "Removed from the server." : "The file could not be removed.");
    if (response.ok) await load();
    setBusy(false);
  }

  if (!allowed) return null;
  return <div className={styles.retention}>
    <label><input type="checkbox" checked={Boolean(policy?.keep)} disabled={busy} onChange={() => void toggle()} /> Keep on server</label>
    {asset ? <button type="button" onClick={() => void remove()} disabled={busy}>Delete from disk</button> : null}
    <small aria-live="polite">{message || (asset ? "Stored on this server." : policy?.keep ? "Queued." : "Streamed on demand.")}</small>
  </div>;
}
```

The `!allowed` early return is the whole access story on the client: a non-admin receives 403 from the retention route, so `allowed` stays false and nothing renders. The server route is the real gate; this only avoids showing dead controls.

In `app/title-actions.tsx`:
- Delete the exported `RequestButton` function entirely.
- In `TitleActions`, delete the `requesting` state, the `request()` function, and the Request `<button>`. Keep the Play button, and render `<RetentionControls title={title} />` inside `styles.actionArea`, after `styles.actions`.
- In `EpisodeActions`, delete the `<RequestButton .../>` line. Episodes have no retention control of their own; retention is title- and season-scoped.
- Update the `availability` copy: for series, `Novi resumes an unfinished episode or selects the first unwatched episode.`; for movies, `Novi resumes unfinished playback and syncs completion across signed-in devices.` Both stay as they are.
- Remove `requestLibrary` from the import from `./acquisition-client`.

In `app/acquisition-client.ts`, delete the `requestLibrary` function. Keep `acquireWatch`, `contextFor`, `acquisitionBody`, `scopeLabel`, and `delay`.

In `app/title/[mediaType]/[tvdbId]/page.tsx`:
- Change the import from `../../../title-actions` to `{ EpisodeActions, TitleActions }`.
- Import `RetentionControls` from `../../../retention-controls`.
- Replace the `<RequestButton title={actionTitle} target={{ kind: "season", seasonNumber: season.seasonNumber }} label="Request season" />` inside each season `<summary>` with `<RetentionControls title={actionTitle} seasonNumber={season.seasonNumber} />`.

Add a `.retention` rule to `app/title/title.module.css` laying the control out inline: `display: flex; align-items: center; gap: 10px; margin-top: 12px; font-size: 0.85rem; opacity: 0.85;`.

Create `app/api/v1/library/assets/[assetId]/route.ts`:

```typescript
import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { LocalLibraryClient } from "@/modules/library/client";
import { getRuntimeBindings } from "@/modules/runtime";
import { ensureNoviSchema } from "@/modules/persistence";

export async function DELETE(_request: Request, context: { params: Promise<{ assetId: string }> }) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to remove library files.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can remove library files.");
  const { assetId } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(assetId)) return problem(400, "invalid_asset_id", "A valid asset ID is required.");
  const database = getRuntimeBindings().DB;
  if (!database) return problem(503, "library_storage_unavailable", "Library storage is unavailable.");
  await ensureNoviSchema(database);
  try { await new LocalLibraryClient().deleteAsset(assetId); } catch { /* A file already gone must still clear its rows. */ }
  await database.batch([
    database.prepare("DELETE FROM media_streams WHERE asset_id = ?").bind(assetId),
    database.prepare("DELETE FROM media_files WHERE asset_id = ?").bind(assetId),
    database.prepare("DELETE FROM media_assets WHERE id = ?").bind(assetId),
    database.prepare("UPDATE acquisitions SET state = 'failed', detail = 'Removed from the Novi library.', updated_at = ? WHERE id = ?").bind(new Date().toISOString(), assetId),
  ]);
  return new Response(null, { status: 204, headers: { "cache-control": "private, no-store" } });
}

function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Library asset error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
```

Setting the acquisition to `failed` rather than deleting it is deliberate: it stops the tick immediately re-downloading a file an admin just removed while the retention policy is still on. The admin turns the policy off to stop it permanently.

- [ ] **Step 4: Verify**

Run: `npm test`

Expected: PASS.

Run `npm run dev` and open a title page. Confirm: exactly one Play button and no Request button; as the local owner the "Keep on server" checkbox appears on the title and on each season header; the checkbox persists across a reload.

- [ ] **Step 5: Commit**

```bash
git add app/retention-controls.tsx app/title-actions.tsx app/acquisition-client.ts "app/title/[mediaType]/[tvdbId]/page.tsx" app/title/title.module.css "app/api/v1/library/assets/[assetId]/route.ts" tests/rendered-html.test.mjs
git commit -m "feat: consolidate playback behind one action with admin retention"
```

---

### Task 10: Start from the beginning

**Files:**
- Modify: `app/playback-history.ts` (`playbackHref`)
- Modify: `app/watch/player.tsx:190-191`
- Modify: `app/watch/[torrentId]/[fileId]/page.tsx`
- Modify: `app/watch/local/[assetId]/page.tsx`
- Modify: `app/title-actions.tsx` (add the Start over buttons)
- Test: `tests/playback-resume.test.mjs`

**Interfaces:**
- Consumes: `playbackHref`, `resumable` (existing).
- Produces: `playbackHref(href, context, options?: { resume?: boolean })` appending `resume=0` when `resume` is false; `NoviPlayer` prop `resumeFromStart?: boolean`.

- [ ] **Step 1: Write the failing test**

Create `tests/playback-resume.test.mjs`. `app/playback-history.ts` imports `@/modules/accounts/client`, which touches `localStorage`, so test the pure query-building in isolation by extracting it. Create the test against a new pure module:

```javascript
import assert from "node:assert/strict";
import { test } from "node:test";
import { playbackSearchParams } from "../modules/playback/href.ts";

const context = { tvdbId: 7, mediaType: "series", name: "Show", year: "2020", seasonNumber: 1, episodeNumber: 2 };

test("a normal play link carries no resume override", () => {
  const parameters = playbackSearchParams(context, {});
  assert.equal(parameters.get("resume"), null);
  assert.equal(parameters.get("tvdbId"), "7");
  assert.equal(parameters.get("season"), "1");
});

test("starting over is expressed as resume=0", () => {
  assert.equal(playbackSearchParams(context, { resume: false }).get("resume"), "0");
});

test("explicitly resuming is the same as the default and stays out of the link", () => {
  assert.equal(playbackSearchParams(context, { resume: true }).get("resume"), null);
});

test("optional context fields are omitted rather than sent empty", () => {
  const parameters = playbackSearchParams({ tvdbId: 7, mediaType: "movie", name: "Film", year: null }, {});
  assert.equal(parameters.get("year"), null);
  assert.equal(parameters.get("season"), null);
  assert.equal(parameters.get("episodeName"), null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/playback-resume.test.mjs`

Expected: FAIL, cannot find module `../modules/playback/href.ts`.

- [ ] **Step 3: Write minimal implementation**

Create `modules/playback/href.ts` holding the query building lifted out of `app/playback-history.ts`, with no imports so it stays testable:

```typescript
export interface PlaybackHrefContext {
  tvdbId: number; mediaType: "series" | "movie"; name: string; year?: string | null; imdbId?: string | null;
  seasonNumber?: number | null; episodeNumber?: number | null; episodeTvdbId?: number | null; episodeName?: string | null; imageUrl?: string | null;
}

/**
 * Build the query a watch page needs. `resume: false` is recorded as `resume=0`
 * so the player knows to ignore saved progress; the default stays absent so
 * existing links keep resuming.
 */
export function playbackSearchParams(context: PlaybackHrefContext, options: { resume?: boolean }) {
  const parameters = new URLSearchParams();
  parameters.set("tvdbId", String(context.tvdbId));
  parameters.set("mediaType", context.mediaType);
  parameters.set("name", context.name);
  if (context.year) parameters.set("year", context.year);
  if (context.imdbId) parameters.set("imdbId", context.imdbId);
  if (Number.isInteger(context.seasonNumber)) parameters.set("season", String(context.seasonNumber));
  if (Number.isInteger(context.episodeNumber)) parameters.set("episode", String(context.episodeNumber));
  if (Number.isInteger(context.episodeTvdbId)) parameters.set("episodeTvdbId", String(context.episodeTvdbId));
  if (context.episodeName) parameters.set("episodeName", context.episodeName);
  if (context.imageUrl) parameters.set("imageUrl", context.imageUrl);
  if (options.resume === false) parameters.set("resume", "0");
  return parameters;
}
```

In `app/playback-history.ts`, rewrite `playbackHref` to delegate, preserving any query already on `href`:

```typescript
export function playbackHref(href: string, context: PlaybackContext, options: { resume?: boolean } = {}) {
  const [pathname, query = ""] = href.split("?");
  const parameters = new URLSearchParams(query);
  for (const [key, value] of playbackSearchParams(context, options)) parameters.set(key, value);
  return `${pathname}?${parameters}`;
}
```

In `app/watch/player.tsx`:
- Add `resumeFromStart = false` to the `NoviPlayer` props.
- At line 190-191, guard the seek: `if (!resumeFromStart && saved && !saved.completed && ...)`.
- Add `resumeFromStart` to that effect's dependency array.

In both `app/watch/[torrentId]/[fileId]/page.tsx` and `app/watch/local/[assetId]/page.tsx`, read the parameter and pass it:

```typescript
const resumeFromStart = scalar(query.resume) === "0";
```

and add `resumeFromStart={resumeFromStart}` to the `<NoviPlayer />` props. Check `app/watch/local/[assetId]/page.tsx` for its own `scalar` helper; if it lacks one, add the same helper already present in the TorBox watch page.

In `app/title-actions.tsx`:
- In `TitleActions`, change `watch()` to accept `resume: boolean` and pass `{ resume }` through to `playbackHref`. Render a secondary button beside the primary one when the primary label starts with `Resume`:

```tsx
{watchLabel.startsWith("Resume") ? <button className={styles.startOver} type="button" onClick={() => void watch(false)} disabled={watching}>Start over</button> : null}
```

- In `EpisodeActions`, do the same: `watch(resume: boolean)`, and render `Start over` when `resumable(item)` is true.

Add a `.startOver` rule to `app/title/title.module.css` styled as a quiet secondary button next to `.watchButton`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/playback-resume.test.mjs`

Expected: PASS, 4 tests.

Run: `npm test`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add modules/playback/href.ts app/playback-history.ts app/watch/player.tsx "app/watch/[torrentId]/[fileId]/page.tsx" "app/watch/local/[assetId]/page.tsx" app/title-actions.tsx app/title/title.module.css tests/playback-resume.test.mjs
git commit -m "feat: let a viewer start an in-progress title over"
```

---

### Task 11: Mark a season or a whole series watched

**Files:**
- Create: `app/api/v1/playback/progress/bulk/route.ts`
- Modify: `app/playback-history.ts` (add `setPlaybackWatchedMany`)
- Modify: `app/title-actions.tsx` (series control) and `app/title/[mediaType]/[tvdbId]/page.tsx` (season control)
- Create: `app/season-actions.tsx`
- Test: `tests/playback-bulk-watched.test.mjs`

**Interfaces:**
- Consumes: `playbackKey`, `contextFor`, `readPlaybackHistory` (existing).
- Produces:
  - `setPlaybackWatchedMany(contexts: PlaybackContext[], completed: boolean): void`
  - `bulkProgressPayload(contexts, completed, existing, now): { items: [], removedKeys: [] }` (pure)
  - `PUT /api/v1/playback/progress/bulk`

- [ ] **Step 1: Write the failing test**

Create `tests/playback-bulk-watched.test.mjs`:

```javascript
import assert from "node:assert/strict";
import { test } from "node:test";
import { bulkProgressPayload } from "../modules/playback/bulk.ts";

const now = "2026-08-24T12:00:00.000Z";
const one = { tvdbId: 9, mediaType: "series", name: "Show", year: null, seasonNumber: 1, episodeNumber: 1 };
const two = { tvdbId: 9, mediaType: "series", name: "Show", year: null, seasonNumber: 1, episodeNumber: 2 };

test("marking watched produces one completed item per episode", () => {
  const payload = bulkProgressPayload([one, two], true, [], now);
  assert.equal(payload.items.length, 2);
  assert.equal(payload.removedKeys.length, 0);
  for (const item of payload.items) { assert.equal(item.completed, true); assert.equal(item.watchedAt, now); }
  assert.deepEqual(payload.items.map((item) => item.key), ["series:9:s1:e1", "series:9:s1:e2"]);
});

test("marking watched preserves a known runtime so progress bars stay honest", () => {
  const existing = [{ key: "series:9:s1:e1", durationSeconds: 1800, positionSeconds: 400, playbackHref: "/watch/1/2" }];
  const payload = bulkProgressPayload([one], true, existing, now);
  assert.equal(payload.items[0].durationSeconds, 1800);
  assert.equal(payload.items[0].positionSeconds, 1800);
  assert.equal(payload.items[0].playbackHref, "/watch/1/2");
});

test("marking unwatched removes keys instead of writing zeroed items", () => {
  const payload = bulkProgressPayload([one, two], false, [], now);
  assert.equal(payload.items.length, 0);
  assert.deepEqual(payload.removedKeys, ["series:9:s1:e1", "series:9:s1:e2"]);
});

test("an empty selection is a no-op, not a request", () => {
  const payload = bulkProgressPayload([], true, [], now);
  assert.equal(payload.items.length, 0);
  assert.equal(payload.removedKeys.length, 0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/playback-bulk-watched.test.mjs`

Expected: FAIL, cannot find module `../modules/playback/bulk.ts`.

- [ ] **Step 3: Write minimal implementation**

Create `modules/playback/bulk.ts`:

```typescript
export interface BulkContext {
  tvdbId: number; mediaType: "series" | "movie"; name: string; year?: string | null; imdbId?: string | null;
  seasonNumber?: number | null; episodeNumber?: number | null; episodeTvdbId?: number | null; episodeName?: string | null; imageUrl?: string | null;
}
export interface BulkExisting { key: string; durationSeconds?: number; positionSeconds?: number; playbackHref?: string | null }

export function bulkKey(context: BulkContext) {
  return context.mediaType === "series" && Number.isInteger(context.seasonNumber) && Number.isInteger(context.episodeNumber)
    ? `series:${context.tvdbId}:s${context.seasonNumber}:e${context.episodeNumber}`
    : `${context.mediaType}:${context.tvdbId}`;
}

/**
 * Build one payload for a whole season or series. Marking unwatched removes the
 * rows outright rather than writing zeroed progress, so "unwatched" and "never
 * started" stay the same state everywhere in the UI.
 */
export function bulkProgressPayload(contexts: BulkContext[], completed: boolean, existing: BulkExisting[], now: string) {
  const keys = contexts.map(bulkKey);
  if (!completed) return { items: [] as never[], removedKeys: keys };
  const items = contexts.map((context, index) => {
    const previous = existing.find((candidate) => candidate.key === keys[index]);
    const duration = previous?.durationSeconds ?? 0;
    return { ...context, key: keys[index], playbackHref: previous?.playbackHref ?? null, positionSeconds: duration, durationSeconds: duration, completed: true, watchedAt: now };
  });
  return { items, removedKeys: [] as string[] };
}
```

In `app/playback-history.ts`, add:

```typescript
export function setPlaybackWatchedMany(contexts: PlaybackContext[], completed: boolean) {
  if (!contexts.length) return;
  const history = readPlaybackHistory();
  const payload = bulkProgressPayload(contexts, completed, history, new Date().toISOString());
  const touched = new Set([...payload.items.map((item) => item.key), ...payload.removedKeys]);
  const accountId = getActiveAccount().id;
  const saved = payload.items.map((item) => ({ ...item, accountId })) as PlaybackHistoryItem[];
  writeHistory([...saved, ...history.filter((item) => !touched.has(item.key))].slice(0, 500));
  void fetch("/api/v1/playback/progress/bulk", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), keepalive: true }).catch(() => undefined);
}
```

Import `bulkProgressPayload` from `@/modules/playback/bulk`.

Create `app/api/v1/playback/progress/bulk/route.ts`. It reuses the same `validProgress` validation the single-item route uses; lift that helper and its small companions (`integer`, `finite`, `text`, `safeHttps`) into `modules/playback/progress-record.ts` and import them from both routes rather than duplicating them. The route:

```typescript
export async function PUT(request: Request) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to save playback progress.");
  const database = getRuntimeBindings().DB; if (!database) return problem(503, "progress_storage_unavailable", "Playback progress storage is unavailable.");
  let value: unknown; try { value = await request.json(); } catch { return problem(400, "invalid_progress", "A JSON progress batch is required."); }
  const body = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const rawItems = Array.isArray(body.items) ? body.items : [];
  const rawKeys = Array.isArray(body.removedKeys) ? body.removedKeys : [];
  if (rawItems.length + rawKeys.length > 500) return problem(413, "progress_batch_too_large", "A progress batch may cover at most 500 entries.");
  const items = rawItems.map(validProgress).filter(Boolean);
  const removedKeys = rawKeys.filter((key): key is string => typeof key === "string" && /^(?:movie:\d+|series:\d+:s\d+:e\d+)$/.test(key));
  if (items.length !== rawItems.length || removedKeys.length !== rawKeys.length) return problem(400, "invalid_progress", "The progress batch contains an invalid entry.");
  if (!items.length && !removedKeys.length) return Response.json({ saved: 0, removed: 0 }, { headers: { "cache-control": "private, no-store" } });
  await ensureNoviSchema(database);
  await database.batch([
    ...items.map((item) => database.prepare(PROGRESS_UPSERT_SQL).bind(...progressBindings(user.id, item!))),
    ...removedKeys.map((key) => database.prepare("DELETE FROM playback_progress WHERE user_id = ? AND progress_key = ?").bind(user.id, key)),
  ]);
  return Response.json({ saved: items.length, removed: removedKeys.length }, { headers: { "cache-control": "private, no-store" } });
}
```

`modules/playback/progress-record.ts` holds the shared pieces so the two routes cannot drift apart. Move `validProgress` and its helpers (`integer`, `finite`, `text`, `safeHttps`) there verbatim from `app/api/v1/playback/progress/route.ts`, export `validProgress`, and add:

```typescript
export const PROGRESS_UPSERT_SQL = "INSERT INTO playback_progress (user_id, progress_key, tvdb_id, media_type, name, year, imdb_id, season_number, episode_number, episode_tvdb_id, episode_name, image_url, playback_href, position_seconds, duration_seconds, completed, watched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, progress_key) DO UPDATE SET name = excluded.name, year = excluded.year, imdb_id = excluded.imdb_id, episode_tvdb_id = excluded.episode_tvdb_id, episode_name = excluded.episode_name, image_url = excluded.image_url, playback_href = excluded.playback_href, position_seconds = excluded.position_seconds, duration_seconds = excluded.duration_seconds, completed = excluded.completed, watched_at = excluded.watched_at WHERE excluded.watched_at >= playback_progress.watched_at";

export type ProgressRecord = NonNullable<ReturnType<typeof validProgress>>;

/** Bind one validated record in the exact column order PROGRESS_UPSERT_SQL declares. */
export function progressBindings(userId: string, item: ProgressRecord) {
  return [userId, item.key, item.tvdbId, item.mediaType, item.name, item.year, item.imdbId, item.seasonNumber, item.episodeNumber, item.episodeTvdbId, item.episodeName, item.imageUrl, item.playbackHref, item.positionSeconds, item.durationSeconds, item.completed ? 1 : 0, item.watchedAt];
}
```

Then rewrite the `PUT` in `app/api/v1/playback/progress/route.ts` to call `database.prepare(PROGRESS_UPSERT_SQL).bind(...progressBindings(user.id, item))`, deleting its now-duplicated local helpers. The existing `GET` and `DELETE` in that file are unchanged.

Create `app/season-actions.tsx`, a small client component rendering the season-level watched toggle, used inside each season `<summary>`:

```tsx
"use client";
import { useEffect, useState } from "react";
import { contextFor, type ActionTitle, type EpisodeActionTarget } from "./acquisition-client";
import { playbackKey, readPlaybackHistory, setPlaybackWatchedMany, subscribePlaybackHistory } from "./playback-history";
import styles from "./title/title.module.css";

export function SeasonWatchedToggle({ title, episodes }: { title: ActionTitle; episodes: EpisodeActionTarget[] }) {
  const [watched, setWatched] = useState(0);
  useEffect(() => {
    const refresh = () => { const history = readPlaybackHistory(); setWatched(episodes.filter((episode) => history.find((item) => item.key === playbackKey(contextFor(title, episode)))?.completed).length); };
    refresh();
    return subscribePlaybackHistory(refresh);
  }, [episodes, title]);
  const complete = episodes.length > 0 && watched === episodes.length;
  return <button className={styles.watchedToggle} type="button" onClick={(event) => { event.preventDefault(); setPlaybackWatchedMany(episodes.map((episode) => contextFor(title, episode)), !complete); }}>{complete ? "Mark season unwatched" : "Mark season watched"}</button>;
}
```

The `event.preventDefault()` matters: the button lives inside a `<summary>`, and without it the click also toggles the `<details>`.

In `app/title/[mediaType]/[tvdbId]/page.tsx`, render `<SeasonWatchedToggle title={actionTitle} episodes={season.episodes.map((episode) => ({ kind: "episode", seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber, episodeTvdbId: episode.tvdbId, episodeName: episode.name }))} />` inside each season `<summary>`, beside the `RetentionControls` added in Task 9.

In `app/title-actions.tsx`, in `TitleActions`, add a series-level control next to the existing movie-only "Mark watched" button, rendered when `title.mediaType === "series"`:

```tsx
{title.mediaType === "series" && episodes.length ? <button type="button" onClick={() => setPlaybackWatchedMany(episodes.map((episode) => contextFor(title, episode)), watchedEpisodes < episodes.length)}>{watchedEpisodes < episodes.length ? "Mark series watched" : "Mark series unwatched"}</button> : null}
```

Import `setPlaybackWatchedMany` alongside `setPlaybackWatched`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/playback-bulk-watched.test.mjs`

Expected: PASS, 4 tests.

Run: `npm test`

Expected: PASS.

Run `npm run dev`, open a series title page, and confirm: "Mark season watched" flips every episode row in that season to watched and back; "Mark series watched" flips them all; the episode counter in the hero updates; a reload preserves the state.

- [ ] **Step 5: Commit**

```bash
git add modules/playback/bulk.ts modules/playback/progress-record.ts app/playback-history.ts app/api/v1/playback/progress/bulk/route.ts app/api/v1/playback/progress/route.ts app/season-actions.tsx app/title-actions.tsx "app/title/[mediaType]/[tvdbId]/page.tsx" tests/playback-bulk-watched.test.mjs
git commit -m "feat: mark a season or a whole series watched"
```

---

## Final verification

After Task 11, run the whole suite and a manual pass:

```bash
npm run lint
npm test
```

Manual checks with `npm run dev`:

1. A title page shows one Play button and no Request button.
2. As owner, Settings shows the Library section; the path preview updates as a template is edited and shows an error for `{Title}/../evil`.
3. Marking a movie "Keep on server", then closing every browser tab, still results in a file appearing under the configured movies folder with the configured name.
4. Resuming a partly watched title offers "Start over", and using it begins at zero.
5. "Mark series watched" updates every episode and survives a reload.
