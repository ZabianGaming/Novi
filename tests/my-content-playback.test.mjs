import * as deploymentProfile from "../modules/deployment/profile.ts";
import * as deploymentCapabilities from "../modules/deployment/capabilities.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import ts from "typescript";
import * as myContent from "../modules/my-content/library.ts";
import { parsePlaybackTarget } from "../app/watch/playback-target.ts";

function compile(path, dependencies = {}) {
  const context = { exports: {}, Response, Request, URL, URLSearchParams, require(name) { if (name.includes("/deployment/profile")) return deploymentProfile; if (name.includes("/deployment/capabilities")) return deploymentCapabilities;
    assert.ok(name in dependencies, `Unexpected dependency ${name}`); return dependencies[name];
  } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return context.exports;
}

test("web watch targets never carry TVDB context", () => {
  const target = parsePlaybackTarget("/watch/web/12/0?tvdbId=1&mediaType=movie&name=Spoof");
  assert.equal(target.webId, "12");
  assert.equal(target.fileId, "0");
  assert.equal(target.context, null);
  assert.equal(target.torrentId, undefined);
  assert.throws(() => parsePlaybackTarget("/watch/web/x/0"), /Invalid playback address/);
  assert.throws(() => parsePlaybackTarget("/watch/web/12"), /Invalid playback address/);
});

function watchProps(download) {
  const registered = [];
  const route = compile("../modules/playback/watch-props.ts", {
    "../torbox/playback-settings": { loadTorBoxPlaybackSettings: async () => ({ directStreamingEnabled: true }) },
    "@/app/watch/playback-target": compile("../app/watch/playback-target.ts"),
    "@/modules/runtime": { getRuntimeBindings: () => ({}) },
    "@/modules/torbox/client": { TorBoxClient: class { async getWebDownload(id) { assert.equal(id, 12); return download; } async getDownload() { throw new Error("web targets must not read torrents"); } } },
    "@/modules/media-sources/transient-registration": { registerTorboxPlaybackSource: async () => { throw new Error("web targets must not register torrents"); }, registerCustomPlaybackSource: async (_db, input) => { registered.push(input); return `item_custom_web_${input.webId}_${input.fileId}`; } },
    "@/modules/library/playback-compatibility": {},
    "@/modules/my-content/library": myContent,
    "../media-sources/cloud-store.ts": { cloudSourcesEnabled: () => true, sourceByProviderKey: async () => null },
  });
  return { route, registered };
}

const saved = { kind: "web", id: 12, name: "Song", ready: true, airlocked: true, files: [{ id: 0, name: "Song lWhqORImND0.mp4", size: 5, mediaType: "video/mp4", streamable: true }] };

test("an AirLocked web video registers a custom catalog item", async () => {
  const { route, registered } = watchProps(saved);
  const resolved = await route.resolveWatchPlayback("/watch/web/12/0");
  assert.equal(resolved.canonicalItemId, "item_custom_web_12_0");
  assert.equal(resolved.sourceId, "source_torbox_web_12_0");
  assert.equal(resolved.title, "Song");
  assert.equal(resolved.context, null);
  assert.equal(resolved.fallbackHlsHref, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(registered)), [{ webId: 12, fileId: 0, title: "Song", fileName: "Song lWhqORImND0.mp4" }]);
});

test("missing, released or non-video web files are not found and never registered", async () => {
  for (const download of [null, { ...saved, airlocked: false }, { ...saved, ready: false }, { ...saved, files: [{ id: 0, name: "archive.zip", size: 5, mediaType: null, streamable: false }] }, { ...saved, files: [{ id: 3, name: "other.mp4", size: 5, mediaType: "video/mp4", streamable: true }] }]) {
    const { route, registered } = watchProps(download);
    await assert.rejects(route.resolveWatchPlayback("/watch/web/12/0"), (error) => error.name === "WebContentNotFoundError");
    assert.equal(registered.length, 0);
  }
});

test("custom sources are stored under web keys in the local catalog", async () => {
  const names = ["NOVI_SOURCE_STORE", "NOVI_CATALOG_STORE"]; const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  for (const name of names) delete process.env[name];
  const { createLocalD1 } = await import("../services/local-d1.mjs");
  const { registerCustomPlaybackSource } = await import("../modules/media-sources/transient-registration.ts");
  const root = await mkdtemp(join(tmpdir(), "novi-my-content-"));
  const database = createLocalD1(join(root, "novi.sqlite3"));
  try {
    assert.equal(await registerCustomPlaybackSource(database, { webId: 12, fileId: 0, title: "Song", fileName: "Song.mp4" }), "item_custom_web_12_0");
    const source = await database.prepare("SELECT id, item_id, provider, provider_key, fingerprint, container FROM media_sources WHERE id = ?").bind("source_torbox_web_12_0").first();
    assert.deepEqual({ ...source }, { id: "source_torbox_web_12_0", item_id: "item_custom_web_12_0", provider: "torbox", provider_key: "web:12:0", fingerprint: "torbox:web:12:0", container: "mp4" });
    const item = await database.prepare("SELECT kind, preferred_title FROM library_items WHERE id = ?").bind("item_custom_web_12_0").first();
    assert.deepEqual({ ...item }, { kind: "movie", preferred_title: "Song" });
    assert.equal((await database.prepare("SELECT COUNT(*) AS n FROM external_ids WHERE item_id = ?").bind("item_custom_web_12_0").first()).n, 0);
  } finally {
    database.close(); await rm(root, { recursive: true, force: true });
    for (const [name, value] of Object.entries(previous)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
  }
});
