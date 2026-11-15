import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as httpProblem from "../modules/http/problem.ts";
import { parseCollectionInput, CollectionInputError, CollectionStorageError } from "../modules/my-content/collections.ts";

const ID = "6f0c2b1e-9a4d-4c3b-8e2f-1a2b3c4d5e6f";
const admin = { id: "admin-1", role: "admin" }, viewer = { id: "viewer-1", role: "member" };

function routes(user, overrides = {}) {
  const calls = [];
  const record = (name, value) => async (...args) => { calls.push([name, ...args]); if (overrides[name]) return overrides[name](...args); return value; };
  const collection = { id: ID, name: "Kids", description: "", position: 0, items: [], updatedAt: "" };
  const store = {
    parseCollectionInput, CollectionInputError, CollectionStorageError,
    createCollection: record("create", collection), updateCollection: record("update", collection),
    deleteCollection: record("delete", true), moveCollection: record("move", [collection]),
  };
  const dependencies = {
    "@/modules/accounts/supabase-server": { getNoviUser: async () => user },
    "@/modules/accounts/roles": { isAdmin: (value) => value?.role === "admin" || value?.role === "owner" },
    "@/modules/my-content/collections": store,
    "@/modules/http/problem": httpProblem,
  };
  const load = (path) => {
    const context = { exports: {}, Response, Request, URL, require: (name) => { assert.ok(name in dependencies, `Unexpected dependency ${name}`); return dependencies[name]; } };
    vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
    return context.exports;
  };
  const base = "../app/api/v1/my-content/collections/";
  const params = (id = ID) => ({ params: Promise.resolve({ id }) });
  const json = (method, body) => new Request("https://novi.test/x", { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  const list = load(base + "route.ts"), one = load(base + "[id]/route.ts"), move = load(base + "[id]/move/route.ts");
  return {
    calls,
    create: (body) => list.POST(json("POST", body)),
    update: (body, id) => one.PATCH(json("PATCH", body), params(id)),
    remove: (id) => one.DELETE(json("DELETE"), params(id)),
    move: (body, id) => move.POST(json("POST", body), params(id)),
  };
}

test("only administrators can change collections", async () => {
  for (const user of [viewer, null]) {
    const api = routes(user);
    const expected = user ? 403 : 401;
    for (const response of [await api.create({ name: "Kids" }), await api.update({ name: "x" }), await api.remove(), await api.move({ direction: "up" })]) assert.equal(response.status, expected);
    assert.deepEqual(api.calls, []);
  }
  const body = await (await routes(viewer).create({ name: "Kids" })).json();
  assert.equal(body.detail, "Only administrators can manage My Content collections.");
});

test("administrators create collections and invalid input never reaches storage", async () => {
  const api = routes(admin);
  const created = await api.create({ name: "  Kids " });
  assert.equal(created.status, 201);
  assert.equal((await created.json()).collection.name, "Kids");
  assert.deepEqual(JSON.parse(JSON.stringify(api.calls[0])), ["create", { name: "Kids" }, "admin-1"]);
  const before = api.calls.length;
  for (const response of [await api.create({ name: "x".repeat(121) }), await api.create("not json"), await api.update({ items: [{ kind: "torrent", id: 1, fileId: 0 }] })]) assert.equal(response.status, 400);
  assert.equal(api.calls.length, before);
});

test("edits, deletes and moves report unknown collections and bad directions", async () => {
  const missing = routes(admin, { update: () => null, delete: () => false, move: () => null });
  assert.equal((await missing.update({ name: "x" })).status, 404);
  assert.equal((await missing.remove()).status, 404);
  assert.equal((await missing.move({ direction: "up" })).status, 404);
  const api = routes(admin);
  assert.equal((await api.update({ name: "x" }, "not-a-uuid")).status, 404);
  assert.equal((await api.move({ direction: "sideways" })).status, 400);
  assert.equal((await api.remove()).status, 204);
  const moved = await api.move({ direction: "up" });
  assert.equal(moved.status, 200);
  assert.equal((await moved.json()).collections.length, 1);
  assert.ok(!api.calls.some(([, id]) => id === "not-a-uuid"));
});

test("a missing collections table explains the migration", async () => {
  const api = routes(admin, { create: () => { throw new CollectionStorageError(true); } });
  const response = await api.create({ name: "Kids" });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).detail, "Collections need the database update. Ask the owner to run the My Content migration.");
});

test("a temporary storage outage is not reported as a missing migration", async () => {
  const outage = Object.assign(new CollectionStorageError(), { missingTable: false });
  const response = await routes(admin, { create: () => { throw outage; } }).create({ name: "Kids" });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).detail, "Collections are temporarily unavailable. Try again shortly.");
});
