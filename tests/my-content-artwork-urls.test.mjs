import assert from "node:assert/strict";
import { after, test } from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const names = ["NOVI_SERVER_ID", "NOVI_CONFIG_ENCRYPTION_KEY"];
const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
Object.assign(process.env, { NOVI_SERVER_ID: "family-preview", NOVI_CONFIG_ENCRYPTION_KEY: "artwork-signing-test-key-with-32-chars" });
after(() => { for (const [name, value] of Object.entries(previous)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; } });
const urls = await import("../modules/my-content/artwork-urls.ts");
const ID = "6f0c2b1e-9a4d-4c3b-8e2f-1a2b3c4d5e6f";
const sigOf = (url) => new URL(url, "https://novi.test").searchParams.get("sig");

test("signed artwork URLs verify only for the same collection, kind, version and server", async () => {
  const url = await urls.signedArtworkUrl(ID, "poster", 1731578400000);
  assert.match(url, new RegExp(`^/api/v1/my-content/images/${ID}/poster/1731578400000\\?sig=[0-9a-f]{64}$`));
  assert.ok(!url.includes(process.env.NOVI_CONFIG_ENCRYPTION_KEY));
  const sig = sigOf(url);
  assert.equal(await urls.verifyArtworkSignature(ID, "poster", 1731578400000, sig), true);
  assert.equal(await urls.verifyArtworkSignature(ID, "wallpaper", 1731578400000, sig), false);
  assert.equal(await urls.verifyArtworkSignature(ID, "poster", 1731578400001, sig), false);
  assert.equal(await urls.verifyArtworkSignature("00000000-0000-4000-8000-000000000000", "poster", 1731578400000, sig), false);
  assert.equal(await urls.verifyArtworkSignature(ID, "poster", 1731578400000, "0".repeat(64)), false);
  assert.equal(await urls.verifyArtworkSignature(ID, "poster", 1731578400000, "short"), false);
  process.env.NOVI_SERVER_ID = "family-production";
  assert.equal(await urls.verifyArtworkSignature(ID, "poster", 1731578400000, sig), false, "another server's link fails");
  process.env.NOVI_SERVER_ID = "family-preview";
});

function imageRoute(read) {
  const calls = [];
  const dependencies = {
    "@/modules/my-content/artwork-urls": urls,
    "@/modules/my-content/artwork": { readArtwork: async (...args) => { calls.push(args); return read(...args); } },
    "@/modules/my-content/collections": { CollectionStorageError: class extends Error {} },
  };
  const context = { exports: {}, Response, Request, URL, require: (name) => { assert.ok(name in dependencies, `Unexpected dependency ${name}`); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/api/v1/my-content/images/[collectionId]/[kind]/[version]/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  const get = (sig, kind = "poster", version = "1731578400000") => context.exports.GET(new Request(`https://novi.test/x?sig=${sig}`), { params: Promise.resolve({ collectionId: ID, kind, version }) });
  return { calls, get };
}

test("artwork is served only for a valid signature and the current version", async () => {
  const sig = sigOf(await urls.signedArtworkUrl(ID, "poster", 1731578400000));
  const stored = { contentType: "image/webp", bytes: new TextEncoder().encode("RIFF0000WEBP"), version: 1731578400000 };
  const bad = imageRoute(() => stored);
  assert.equal((await bad.get("0".repeat(64))).status, 404);
  assert.equal((await bad.get(sig, "banner")).status, 404);
  assert.equal(bad.calls.length, 0, "a bad signature never reads the database");
  const good = imageRoute(() => stored);
  const response = await good.get(sig);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/webp");
  assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(new TextDecoder().decode(await response.arrayBuffer()), "RIFF0000WEBP");
  assert.equal((await imageRoute(() => ({ ...stored, version: 5 })).get(sig)).status, 404, "a replaced image's old link is gone");
  assert.equal((await imageRoute(() => null).get(sig)).status, 404);
});

test("the artwork path is the only My Content route reachable without a session", () => {
  const proxy = readFileSync(new URL("../proxy.ts", import.meta.url), "utf8");
  assert.match(proxy, /\\\/api\\\/v1\\\/my-content\\\/images\\\/\[0-9a-f-\]\{36\}\\\/\(poster\|wallpaper\)\\\/\\d\{1,15\}\$/);
  assert.match(proxy, /searchParams\.has\("sig"\)/);
});
