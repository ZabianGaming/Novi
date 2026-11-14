import assert from "node:assert/strict";
import { after, test } from "node:test";

const names = ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID"];
const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
Object.assign(process.env, { SUPABASE_URL: "https://collections.example.test", SUPABASE_SECRET_KEY: "collections-secret", NOVI_SERVER_ID: "family-preview" });
const originalFetch = globalThis.fetch;
let rows = [];
let requests = [];
let fail = false;
const row = (id, position, extra = {}) => ({ id, server_id: "family-preview", name: "Collection " + id, description: "", position, items: [], updated_at: "2026-11-14T00:00:00Z", ...extra });
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const body = request.method === "GET" || request.method === "HEAD" ? null : await request.json().catch(() => null);
  requests.push({ method: request.method, url, body });
  assert.equal(url.origin, "https://collections.example.test");
  if (fail) return Response.json({ code: "42P01", message: "relation \"novi_custom_collections\" does not exist secret-detail" }, { status: 404 });
  assert.equal(url.searchParams.get("server_id"), request.method === "POST" ? null : "eq.family-preview");
  if (request.method === "GET") return Response.json(rows);
  if (request.method === "POST") return Response.json([{ ...row("new", body.position), ...body, id: "00000000-0000-4000-8000-000000000009" }], { status: 201 });
  if (request.method === "PATCH") {
    const id = url.searchParams.get("id").slice(3);
    const match = rows.find((entry) => entry.id === id);
    return Response.json(match ? [{ ...match, ...body }] : []);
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
const reset = (list = []) => { rows = list; requests = []; fail = false; };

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

test("moving swaps with the neighbour and is a no-op at the ends", async () => {
  reset([row("a", 0), row("b", 1), row("c", 2)]);
  const moved = await store.moveCollection("b", "up");
  const updates = requests.filter((entry) => entry.method === "PATCH").map((entry) => [entry.url.searchParams.get("id"), entry.body.position]);
  assert.deepEqual(updates.sort(), [["eq.a", 1], ["eq.b", 0]]);
  assert.deepEqual(moved.map((entry) => entry.id), ["b", "a", "c"]);
  reset([row("a", 0), row("b", 1)]);
  assert.deepEqual((await store.moveCollection("a", "up")).map((entry) => entry.id), ["a", "b"]);
  assert.deepEqual((await store.moveCollection("b", "down")).map((entry) => entry.id), ["a", "b"]);
  assert.ok(!requests.some((entry) => entry.method === "PATCH"));
  assert.equal(await store.moveCollection("missing", "up"), null);
});

test("updates and deletes report unknown collections", async () => {
  reset([row("a", 0)]);
  assert.equal((await store.updateCollection("a", { name: "Renamed" })).name, "Renamed");
  assert.equal(await store.updateCollection("zzz", { name: "x" }), null);
  assert.equal(await store.deleteCollection("a"), true);
  assert.equal(await store.deleteCollection("zzz"), false);
});

test("storage failures do not leak upstream detail", async () => {
  reset(); fail = true;
  await assert.rejects(store.listCollections(), (error) => error instanceof store.CollectionStorageError && error.status === 503 && !error.message.includes("secret-detail"));
});

test("the migration is additive and enforces the collection limits", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { readFile } = await import("node:fs/promises");
  const pg = new PGlite();
  await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  const sql = await readFile(new URL("../supabase/migrations/202611140001_custom_collections.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /\b(alter table (?!public\.novi_custom_collections)|drop |create or replace function)/i, "touches nothing else");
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
