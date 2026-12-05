import assert from "node:assert/strict";
import { after, test } from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as httpProblem from "../modules/http/problem.ts";

const names = ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID"];
const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
Object.assign(process.env, { SUPABASE_URL: "https://artwork.example.test", SUPABASE_SECRET_KEY: "artwork-secret", NOVI_SERVER_ID: "family-preview" });
const originalFetch = globalThis.fetch;
const ID = "6f0c2b1e-9a4d-4c3b-8e2f-1a2b3c4d5e6f";
let collections = new Set([ID]);
let requests = [];
let failCode = null;
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const body = ["GET", "HEAD"].includes(request.method) ? null : await request.json().catch(() => null);
  requests.push({ method: request.method, url, body });
  if (failCode) return Response.json({ code: failCode, message: "missing secret-detail" }, { status: 404 });
  if (url.pathname.endsWith("/novi_custom_collections")) return Response.json(collections.has(url.searchParams.get("id")?.slice(3)) ? [{ id: ID }] : []);
  if (request.method === "POST") return Response.json([{ ...body, updated_at: "2026-11-14T10:00:00.000Z" }], { status: 201 });
  if (request.method === "DELETE") return Response.json(url.searchParams.get("kind") === "eq.poster" ? [{ kind: "poster" }] : []);
  return Response.json([{ collection_id: ID, kind: "poster", updated_at: "2026-11-14T10:00:00.000Z", content_type: "image/webp", data: Buffer.from("RIFF0000WEBPdata").toString("base64") }]);
};
const artwork = await import("../modules/my-content/artwork.ts");
const { CollectionStorageError } = await import("../modules/my-content/collections.ts");
after(() => {
  globalThis.fetch = originalFetch;
  for (const [name, value] of Object.entries(previous)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
});
const reset = () => { collections = new Set([ID]); requests = []; failCode = null; };
const bytes = (...values) => new Uint8Array(values);
const jpeg = bytes(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3);
const webp = new TextEncoder().encode("RIFF0000WEBPVP8 ");
const png = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a);

test("only real JPEG or WebP images up to 1 MB are accepted", () => {
  assert.equal(artwork.checkImage("image/jpeg", jpeg), "image/jpeg");
  assert.equal(artwork.checkImage("image/webp", webp), "image/webp");
  for (const [type, value, status] of [["image/png", png, 415], ["image/jpeg", png, 415], ["image/webp", jpeg, 415], [null, jpeg, 415], ["image/jpeg", new Uint8Array(1_048_577).fill(0xff), 413]]) {
    assert.throws(() => artwork.checkImage(type, value), (error) => error instanceof artwork.ArtworkInputError && error.status === status, `${type} ${status}`);
  }
});

test("artwork is saved only for this server's collections", async () => {
  reset();
  const version = await artwork.saveArtwork(ID, "poster", "image/jpeg", jpeg);
  assert.equal(version, Date.parse("2026-11-14T10:00:00.000Z"));
  const upsert = requests.find((entry) => entry.method === "POST");
  assert.equal(upsert.body.server_id, "family-preview");
  assert.equal(upsert.body.collection_id, ID);
  assert.equal(upsert.body.kind, "poster");
  assert.equal(Buffer.from(upsert.body.data, "base64").toString("hex"), Buffer.from(jpeg).toString("hex"));
  reset(); collections = new Set();
  assert.equal(await artwork.saveArtwork(ID, "poster", "image/jpeg", jpeg), null);
  assert.ok(!requests.some((entry) => entry.method === "POST"));
});

test("artwork versions are listed without the image data", async () => {
  reset();
  const versions = await artwork.listArtworkVersions();
  assert.deepEqual(versions.get(ID), { poster: Date.parse("2026-11-14T10:00:00.000Z") });
  assert.doesNotMatch(requests[0].url.searchParams.get("select"), /data/);
  assert.equal(requests[0].url.searchParams.get("server_id"), "eq.family-preview");
});

test("artwork reads back as bytes and deletes report what was removed", async () => {
  reset();
  const image = await artwork.readArtwork(ID, "poster");
  assert.equal(image.contentType, "image/webp");
  assert.equal(new TextDecoder().decode(image.bytes), "RIFF0000WEBPdata");
  assert.equal(await artwork.deleteArtwork(ID, "poster"), true);
  assert.equal(await artwork.deleteArtwork(ID, "wallpaper"), false);
});

test("a missing artwork table is reported as a missing migration", async () => {
  reset(); failCode = "42P01";
  await assert.rejects(artwork.listArtworkVersions(), (error) => error instanceof CollectionStorageError && error.missingTable === true && !error.message.includes("secret-detail"));
});

test("the artwork migration is additive and enforces its limits", async () => {
  const { freshPGlite } = await import("./fixtures/pglite.mjs");
  const pg = freshPGlite();
  await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  await pg.exec(readFileSync(new URL("../supabase/migrations/202611140001_custom_collections.sql", import.meta.url), "utf8"));
  const sql = readFileSync(new URL("../supabase/migrations/202611140002_custom_collection_images.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /\b(alter table (?!public\.novi_custom_collection_images)|drop |create or replace function)/i);
  await pg.exec(sql); await pg.exec(sql);
  const id = (await pg.query("insert into public.novi_custom_collections (server_id, name) values ('family-preview', 'Kids') returning id")).rows[0].id;
  const insert = (kind, type, data) => pg.query("insert into public.novi_custom_collection_images (server_id, collection_id, kind, content_type, data) values ('family-preview', $1, $2, $3, $4)", [id, kind, type, data]);
  await insert("poster", "image/jpeg", "abc");
  await assert.rejects(insert("banner", "image/jpeg", "abc"));
  await assert.rejects(insert("wallpaper", "image/png", "abc"));
  await assert.rejects(insert("wallpaper", "image/jpeg", "x".repeat(1_400_001)));
  await pg.query("delete from public.novi_custom_collections where id = $1", [id]);
  assert.equal((await pg.query("select count(*)::int as n from public.novi_custom_collection_images")).rows[0].n, 0, "artwork goes with its collection");
  const grants = await pg.query("select grantee from information_schema.role_table_grants where table_name = 'novi_custom_collection_images' and grantee in ('anon','authenticated')");
  assert.equal(grants.rows.length, 0);
  await pg.close();
});

function route(user, overrides = {}) {
  const calls = [];
  const dependencies = {
    "@/modules/accounts/supabase-server": { getNoviUser: async () => user },
    "@/modules/accounts/roles": { isAdmin: (value) => value?.role === "admin" || value?.role === "owner" },
    "@/modules/my-content/artwork": {
      checkImage: artwork.checkImage, ArtworkInputError: artwork.ArtworkInputError,
      saveArtwork: async (...args) => { calls.push(["save", ...args]); return overrides.save ? overrides.save() : 123; },
      deleteArtwork: async (...args) => { calls.push(["delete", ...args]); return overrides.delete ? overrides.delete() : true; },
    },
    "@/modules/my-content/collections": { CollectionStorageError },
    "@/modules/http/problem": httpProblem,
  };
  const context = { exports: {}, Response, Request, URL, Uint8Array, require: (name) => { assert.ok(name in dependencies, `Unexpected dependency ${name}`); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/api/v1/my-content/collections/[id]/images/[kind]/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  const params = (kind = "poster", id = ID) => ({ params: Promise.resolve({ id, kind }) });
  const put = (body, type, kind, id) => context.exports.PUT(new Request("https://novi.test/x", { method: "PUT", headers: type ? { "content-type": type } : {}, body }), params(kind, id));
  const remove = (kind, id) => context.exports.DELETE(new Request("https://novi.test/x", { method: "DELETE" }), params(kind, id));
  return { calls, put, remove };
}

test("uploads are for administrators and are checked before storage", async () => {
  const viewer = route({ id: "v", role: "member" });
  assert.equal((await viewer.put(jpeg, "image/jpeg")).status, 403);
  assert.equal((await route(null).put(jpeg, "image/jpeg")).status, 401);
  assert.deepEqual(viewer.calls, []);
  const admin = route({ id: "a", role: "admin" });
  assert.equal((await admin.put(png, "image/png")).status, 415);
  assert.equal((await admin.put(jpeg, "image/jpeg", "banner")).status, 404);
  assert.equal((await admin.put(jpeg, "image/jpeg", "poster", "nope")).status, 404);
  assert.equal(admin.calls.length, 0);
  const saved = await admin.put(jpeg, "image/jpeg");
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { version: 123 });
  assert.equal((await route({ id: "a", role: "admin" }, { save: () => null }).put(jpeg, "image/jpeg")).status, 404);
  assert.equal((await admin.remove("poster")).status, 204);
  assert.equal((await route({ id: "a", role: "admin" }, { delete: () => false }).remove("poster")).status, 404);
});

test("a missing artwork table tells the owner to run the migration", async () => {
  const response = await route({ id: "a", role: "admin" }, { save: () => { throw new CollectionStorageError(true); } }).put(jpeg, "image/jpeg");
  assert.equal(response.status, 503);
  assert.equal((await response.json()).detail, "Artwork needs the database update. Ask the owner to run the My Content artwork migration.");
});
