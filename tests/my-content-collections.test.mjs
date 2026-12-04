import assert from "node:assert/strict";
import { after, test } from "node:test";

const names = ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID"];
const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
Object.assign(process.env, { SUPABASE_URL: "https://collections.example.test", SUPABASE_SECRET_KEY: "collections-secret", NOVI_SERVER_ID: "family-preview" });
const originalFetch = globalThis.fetch;
let rows = [];
let requests = [];
let fail = false;
let failCode = "42P01";
let moveCalls = [];
let moveResult = () => [];
let beforePatch = null;
const row = (id, position, extra = {}) => ({ id, server_id: "family-preview", name: "Collection " + id, description: "", position, items: [], updated_at: "2026-11-14T00:00:00Z", ...extra });
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const body = request.method === "GET" || request.method === "HEAD" ? null : await request.json().catch(() => null);
  requests.push({ method: request.method, url, body });
  assert.equal(url.origin, "https://collections.example.test");
  if (fail) return Response.json({ code: failCode, message: "relation \"novi_custom_collections\" does not exist secret-detail" }, { status: failCode === "42P01" ? 404 : 500 });
  if (!url.pathname.includes("/rpc/")) assert.equal(url.searchParams.get("server_id"), request.method === "POST" ? null : "eq.family-preview");
  if (url.pathname.endsWith("/rpc/novi_move_custom_collection")) { moveCalls.push(body); return Response.json(moveResult(body)); }
  if (request.method === "GET") { const id = url.searchParams.get("id")?.slice(3); return Response.json(id ? rows.filter((entry) => entry.id === id) : rows); }
  if (request.method === "POST") return Response.json([{ ...row("new", body.position), ...body, id: "00000000-0000-4000-8000-000000000009" }], { status: 201 });
  if (request.method === "PATCH") {
    beforePatch?.();
    const id = url.searchParams.get("id").slice(3);
    const version = url.searchParams.get("updated_at")?.slice(3);
    const match = rows.find((entry) => entry.id === id && (!version || entry.updated_at === version));
    if (match) Object.assign(match, body);
    return Response.json(match ? [{ ...match }] : []);
  }
  if (request.method === "DELETE") {
    const id = url.searchParams.get("id").slice(3);
    return Response.json(rows.filter((entry) => entry.id === id).map((entry) => ({ id: entry.id })));
  }
  throw new Error("unexpected " + request.method);
};
const store = await import("../modules/my-content/collections.ts");
after(() => {
  globalThis.fetch = originalFetch;
  for (const [name, value] of Object.entries(previous)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
});
const reset = (list = []) => { rows = list; requests = []; fail = false; failCode = "42P01"; moveCalls = []; moveResult = () => []; beforePatch = null; };

test("collection input is trimmed and validated", () => {
  const parsed = store.parseCollectionInput({ name: "  Kids  ", description: " Fun ", items: [{ kind: "web", id: 1, fileId: 0, title: "" }, { kind: "web", id: 2, fileId: 3, title: " Party " }] }, false);
  assert.equal(parsed.name, "Kids");
  assert.equal(parsed.description, "Fun");
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.items)), [{ kind: "web", id: 1, fileId: 0 }, { kind: "web", id: 2, fileId: 3, title: "Party" }]);
  assert.deepEqual(Object.keys(store.parseCollectionInput({ description: "x" }, true)), ["description"]);
  const item = { kind: "web", id: 1, fileId: 0 };
  for (const [label, value, partial] of [
    ["long name", { name: "x".repeat(121) }, false],
    ["missing name", { description: "x" }, false],
    ["blank name", { name: "   " }, true],
    ["long description", { name: "a", description: "x".repeat(1001) }, false],
    ["too many items", { items: Array.from({ length: 501 }, (_, id) => ({ kind: "web", id: id + 1, fileId: 0 })) }, true],
    ["duplicate", { items: [item, { ...item }] }, true],
    ["torrent", { items: [{ kind: "torrent", id: 1, fileId: 0 }] }, true],
    ["zero id", { items: [{ kind: "web", id: 0, fileId: 0 }] }, true],
    ["negative file", { items: [{ kind: "web", id: 1, fileId: -1 }] }, true],
    ["long title", { items: [{ ...item, title: "x".repeat(201) }] }, true],
    ["items not array", { items: "x" }, true],
    ["not an object", "x", true],
  ]) assert.throws(() => store.parseCollectionInput(value, partial), (error) => error instanceof store.CollectionInputError && error.status === 400, label);
});

test("collections list only this server's rows in order", async () => {
  reset([row("a", 0, { items: [{ kind: "web", id: 1, fileId: 0 }] })]);
  const list = await store.listCollections();
  assert.equal(requests[0].url.pathname, "/rest/v1/novi_custom_collections");
  assert.match(requests[0].url.searchParams.get("order"), /^position\.asc/);
  assert.deepEqual(JSON.parse(JSON.stringify(list)), [{ id: "a", name: "Collection a", description: "", position: 0, items: [{ kind: "web", id: 1, fileId: 0 }], updatedAt: "2026-11-14T00:00:00Z" }]);
});

test("a new collection goes last and records its creator", async () => {
  reset([row("a", 0), row("b", 4)]);
  const created = await store.createCollection({ name: "Kids" }, "user-1");
  const insert = requests.find((entry) => entry.method === "POST");
  assert.equal(insert.body.server_id, "family-preview");
  assert.equal(insert.body.position, 5);
  assert.equal(insert.body.created_by, "user-1");
  assert.deepEqual(insert.body.items, []);
  assert.equal(created.name, "Kids");
});

test("the 101st collection is refused before writing", async () => {
  reset(Array.from({ length: 100 }, (_, index) => row("c" + index, index)));
  await assert.rejects(store.createCollection({ name: "One more" }, "user-1"), (error) => error instanceof store.CollectionInputError && /up to 100/.test(error.message));
  assert.ok(!requests.some((entry) => entry.method === "POST"));
});

test("moving runs as one database transaction for this server", async () => {
  reset();
  moveResult = () => [row("b", 0), row("a", 1)];
  const moved = await store.moveCollection("00000000-0000-4000-8000-00000000000b", "up");
  assert.deepEqual(JSON.parse(JSON.stringify(moveCalls)), [{ p_server_id: "family-preview", p_id: "00000000-0000-4000-8000-00000000000b", p_direction: "up" }]);
  assert.deepEqual(moved.map((entry) => entry.id), ["b", "a"]);
  assert.ok(!requests.some((entry) => entry.method === "PATCH"), "no row-by-row updates");
  moveResult = () => [];
  assert.equal(await store.moveCollection("00000000-0000-4000-8000-0000000000ff", "up"), null);
});

test("updates and deletes report unknown collections", async () => {
  reset([row("a", 0)]);
  assert.equal((await store.updateCollection("a", { name: "Renamed" })).name, "Renamed");
  assert.equal(await store.updateCollection("zzz", { name: "x" }), null);
  assert.equal(await store.deleteCollection("a"), true);
  assert.equal(await store.deleteCollection("zzz"), false);
});

test("storage failures do not leak upstream detail and say whether the migration is missing", async () => {
  reset(); fail = true;
  await assert.rejects(store.listCollections(), (error) => error instanceof store.CollectionStorageError && error.status === 503 && error.missingTable === true && !error.message.includes("secret-detail"));
  failCode = "57014";
  await assert.rejects(store.listCollections(), (error) => error instanceof store.CollectionStorageError && error.missingTable === false);
});

test("the migration is additive and enforces the collection limits", async () => {
  const { freshPGlite } = await import("./fixtures/pglite.mjs");
  const { readFile } = await import("node:fs/promises");
  const pg = freshPGlite();
  await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  const sql = await readFile(new URL("../supabase/migrations/202611140001_custom_collections.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /\b(alter table (?!public\.novi_custom_collections)|drop |create or replace function (?!public\.novi_move_custom_collection))/i, "touches nothing else");
  await pg.exec(sql);
  await pg.exec(sql); // re-running is harmless
  await pg.query("insert into public.novi_custom_collections (server_id, name, items) values ($1, $2, $3)", ["family-preview", "Kids", JSON.stringify([{ kind: "web", id: 1, fileId: 0 }])]);
  for (const [label, values] of [
    ["blank name", ["family-preview", "   ", "[]"]],
    ["bad server", ["-bad", "Kids", "[]"]],
    ["items object", ["family-preview", "Kids", "{}"]],
    ["too many items", ["family-preview", "Kids", JSON.stringify(Array.from({ length: 501 }, (_, id) => ({ kind: "web", id: id + 1, fileId: 0 })))]],
  ]) await assert.rejects(pg.query("insert into public.novi_custom_collections (server_id, name, items) values ($1, $2, $3)", values), undefined, label);
  const grants = await pg.query("select grantee from information_schema.role_table_grants where table_name = 'novi_custom_collections' and grantee in ('anon','authenticated')");
  assert.equal(grants.rows.length, 0);
  await pg.close();
});

test("the move function renumbers every row so gaps left by deletes cannot misorder", async () => {
  const { freshPGlite } = await import("./fixtures/pglite.mjs");
  const { readFile } = await import("node:fs/promises");
  const pg = freshPGlite();
  await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  await pg.exec(await readFile(new URL("../supabase/migrations/202611140001_custom_collections.sql", import.meta.url), "utf8"));
  const insert = (name, position, server = "family-preview") => pg.query("insert into public.novi_custom_collections (server_id, name, position) values ($1, $2, $3) returning id", [server, name, position]).then((result) => result.rows[0].id);
  const a = await insert("A", 3), b = await insert("B", 4), c = await insert("C", 5);
  const other = await insert("Other server", 0, "family-production");
  const move = async (id, direction) => (await pg.query("select name, position from public.novi_move_custom_collection($1, $2, $3)", ["family-preview", id, direction])).rows;
  assert.deepEqual(await move(c, "up"), [{ name: "A", position: 0 }, { name: "C", position: 1 }, { name: "B", position: 2 }]);
  assert.deepEqual(await move(a, "up"), [{ name: "A", position: 0 }, { name: "C", position: 1 }, { name: "B", position: 2 }], "first up is a no-op");
  assert.deepEqual(await move(b, "down"), [{ name: "A", position: 0 }, { name: "C", position: 1 }, { name: "B", position: 2 }], "last down is a no-op");
  assert.deepEqual(await move(other, "up"), [], "another server's collection is unknown here");
  assert.equal((await pg.query("select position from public.novi_custom_collections where id = $1", [other])).rows[0].position, 0);
  await assert.rejects(move(a, "sideways"));
  const execute = await pg.query("select grantee from information_schema.routine_privileges where routine_name = 'novi_move_custom_collection' and grantee in ('PUBLIC','anon','authenticated')");
  assert.equal(execute.rows.length, 0, "only service_role may call it");
  await pg.close();
});

const web = (id, fileId = 0) => ({ kind: "web", id, fileId });
const patches = () => requests.filter((entry) => entry.method === "PATCH");

test("adding videos only writes over the version it read", async () => {
  reset([row("a", 0, { items: [web(1)] })]);
  await store.changeCollectionItems("a", [web(2)], []);
  assert.equal(patches()[0].url.searchParams.get("updated_at"), "eq.2026-11-14T00:00:00Z");
  assert.deepEqual(rows[0].items, [web(1), web(2)]);
});

test("a concurrent edit is kept: the change is reapplied to the newer collection", async () => {
  reset([row("a", 0, { items: [web(1)] })]);
  let raced = false;
  beforePatch = () => { if (!raced) { raced = true; Object.assign(rows[0], { items: [web(1), web(5)], updated_at: "2026-11-14T00:00:01Z" }); } };
  const result = await store.changeCollectionItems("a", [web(2)], []);
  assert.deepEqual(rows[0].items, [web(1), web(5), web(2)], "the other edit's video survives");
  assert.deepEqual(result.items, [web(1), web(5), web(2)]);
  assert.equal(patches().length, 2);
});

test("repeated conflicts give up with a conflict error instead of overwriting", async () => {
  reset([row("a", 0, { items: [web(1)] })]);
  let tick = 0;
  beforePatch = () => { rows[0].updated_at = `2026-11-14T00:00:0${++tick}Z`; };
  await assert.rejects(store.changeCollectionItems("a", [web(2)], []), (error) => error instanceof store.CollectionConflictError && error.status === 409);
  assert.deepEqual(rows[0].items, [web(1)]);
});

test("a collection deleted meanwhile reports as missing", async () => {
  reset([row("a", 0, { items: [web(1)] })]);
  beforePatch = () => { rows = []; };
  assert.equal(await store.changeCollectionItems("a", [web(2)], []), null);
});

test("removing a video everywhere uses the same guarded write", async () => {
  reset([row("a", 0, { items: [web(1), web(2)] }), row("b", 1, { items: [web(3)] }), row("c", 2, { items: [web(2)] })]);
  assert.equal(await store.removeFromAllCollections(web(2)), 2);
  assert.deepEqual(rows.map((entry) => entry.items), [[web(1)], [web(3)], []]);
  assert.ok(patches().every((entry) => entry.url.searchParams.get("updated_at")), "every write is conditional");
});

test("one invalid stored entry no longer hides or erases the rest of a collection", async () => {
  const bad = { kind: "youtube", id: "x" };
  reset([row("a", 0, { items: [web(1), bad, web(2), web(1)] })]);
  assert.deepEqual((await store.listCollections())[0].items, [web(1), web(2)], "valid entries are still shown; the duplicate is dropped");
  await store.changeCollectionItems("a", [web(3)], [web(2)]);
  assert.deepEqual(rows[0].items, [web(1), web(3), bad], "the unreadable entry is written back untouched");
});
