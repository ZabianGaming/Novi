import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as types from "../modules/acquisition/saved-media-types.ts";
import * as problem from "../modules/http/problem.ts";

class SavedMediaError extends Error { constructor(message, status = 503) { super(message); this.status = status; } }
function fixture(viewerRoute = false) {
  const state = { user: { id: "owner" }, admin: true, actions: [] };
  const dependencies = {
    "@/modules/accounts/supabase-server": { getNoviUser: async () => state.user },
    "@/modules/accounts/roles": { isAdmin: () => state.admin },
    "@/modules/acquisition/saved-media-types": types,
    "@/modules/http/problem": problem,
    "@/modules/acquisition/saved-media-store": { SavedMediaError,
      listSavedMedia: async target => { state.actions.push(["list", target]); return { versions: [], defaultEdition: null }; },
      listSavedMediaSources: async (...args) => { state.actions.push(["sources", ...args]); return { sources: [], total: 0 }; },
      listSavedMediaSourceVersions: async (...args) => { state.actions.push(["source-versions", ...args]); return { versions: [], total: 0 }; },
      editSavedMedia: async (...args) => state.actions.push(["edit", ...args]),
      removeSavedMediaSource: async (...args) => state.actions.push(["remove-source", ...args]),
      setSavedMediaDefault: async (...args) => state.actions.push(["default", ...args]),
      removeSavedMedia: async (...args) => state.actions.push(["remove", ...args]),
    },
    "@/modules/torbox/client": { TorBoxClientError: class extends Error {}, TorBoxClient: class {} },
    "@/modules/acquisition/saved-media-management": {
      saveManualMappings: async (...args) => { state.actions.push(["save", ...args]); return 1; },
      importManualMagnet: async value => { state.actions.push(["import", value]); return { ready: false }; },
    },
  };
  const load = (path, modules) => {
    const context = { exports: {}, Response, URL, AbortSignal, TextDecoder, Uint8Array,
      require: name => { assert.ok(name in modules, name); return modules[name]; } };
    vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
    return context.exports;
  };
  // The admin route delegates to the handlers it shares with the local curation app.
  if (!viewerRoute) dependencies["@/modules/acquisition/saved-versions-api"] = load("../modules/acquisition/saved-versions-api.ts", {
    "../torbox/client.ts": dependencies["@/modules/torbox/client"], "./saved-media-types.ts": types, "../http/problem.ts": problem,
    "./saved-media-store.ts": dependencies["@/modules/acquisition/saved-media-store"],
    "./saved-media-management.ts": dependencies["@/modules/acquisition/saved-media-management"],
  });
  const route = load(`../app/api/v1/${viewerRoute ? "library" : "admin"}/saved-versions/route.ts`, dependencies);
  return { state, get: query => route.GET(new Request(`https://novi.test/api/v1/${viewerRoute ? "library" : "admin"}/saved-versions?${query}`)),
    post: body => route.POST(new Request("https://novi.test/api/v1/admin/saved-versions", { method: "POST", body: JSON.stringify(body) })) };
}
test("saved version management authenticates administrators before reads or provider mutations", async () => {
  const f = fixture();
  f.state.user = null;
  assert.equal((await f.get("mode=account")).status, 401);
  assert.equal((await f.post({ action: "import", magnet: "magnet:?xt=urn:btih:" + "a".repeat(40) })).status, 401);
  f.state.user = { id: "viewer" }; f.state.admin = false;
  assert.equal((await f.get("mediaType=movie&tvdbId=1")).status, 403);
  assert.equal((await f.post({ action: "airlock", torrentId: 1, protect: true })).status, 403);
  assert.equal(f.state.actions.length, 0);
});
test("management bounds and validates mapping requests before changing storage", async () => {
  const f = fixture();
  const body = { action: "save", mediaType: "movie", tvdbId: 7, torrentId: 1, label: "Extended 1080p", edition: "extended", makeDefault: true, mappings: [{ fileId: 0 }] };
  for (const invalid of [{ ...body, mappings: [] }, { ...body, mappings: Array(501).fill({ fileId: 0 }) }, { ...body, edition: "4k" }, { ...body, mappings: [{ fileId: -1 }] },
    { ...body, mediaType: "series", mappings: [{ fileId: 0, season: 1 }] }, { ...body, makeDefault: "yes" }]) assert.equal((await f.post(invalid)).status, 400);
  assert.equal(f.state.actions.length, 0);
  assert.equal((await f.post({ ...body, label: "a".repeat(200001) })).status, 413);
  const response = await f.post(body); assert.equal(response.status, 200); assert.equal((await response.json()).count, 1);
  assert.equal(f.state.actions[0][2].mappings[0].fileId, 0, "file zero is valid");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
});
test("household viewers can list exact episode versions but cannot supply malformed catalog targets", async () => {
  const f = fixture(true); f.state.admin = false;
  const response = await f.get("mediaType=series&tvdbId=7&season=0&episode=1");
  assert.equal(response.status, 200); assert.equal(f.state.actions[0][1].season, 0);
  assert.equal((await f.get("mediaType=series&tvdbId=7&season=0")).status, 400);
  f.state.user = null; assert.equal((await f.get("mediaType=movie&tvdbId=7")).status, 401);
});

test("manual inventory and metadata editing enforce admin access, bounded pagination and exact identities", async () => {
 const f = fixture(), hash = "a".repeat(40), id = "11111111-1111-1111-1111-111111111111";
 f.state.admin = false;
 assert.equal((await f.get("mode=all")).status, 403);
 assert.equal((await f.post({ action: "remove-source", hash })).status, 403);
 f.state.admin = true;
 assert.equal((await f.get("mode=all&page=2&q=Film")).status, 200);
 assert.deepEqual(f.state.actions[0], ["sources", 2, "Film"]);
 assert.equal((await f.get(`mode=source-versions&hash=${hash}&page=1`)).status, 200);
 assert.deepEqual(f.state.actions[1], ["source-versions", hash, 1]);
 for (const query of ["mode=all&page=-1", "mode=all&page=1.5", "mode=all&page=10001", "mode=source-versions&hash=bad", `mode=all&q=${"x".repeat(121)}`]) assert.equal((await f.get(query)).status, 400);
 const body = { action: "edit", mediaType: "movie", tvdbId: 7, id, label: " Extended 1080p ", edition: "extended" };
 assert.equal((await f.post(body)).status, 200);
 assert.equal(f.state.actions.at(-1)[3], "Extended 1080p");
 for (const invalid of [{ ...body, label: " " }, { ...body, edition: "4k" }, { ...body, id: "bad" }]) assert.equal((await f.post(invalid)).status, 400);
 assert.equal((await f.post({ action: "remove-source", hash })).status, 200);
 assert.deepEqual(f.state.actions.at(-1), ["remove-source", hash]);
 assert.equal((await f.post({ action: "remove-source", hash: "bad" })).status, 400);
});

test("named defaults accept only a valid saved identity or explicit automatic selection", async () => {
 const f = fixture(), id = "11111111-1111-1111-1111-111111111111";
 const body = { action: "default", mediaType: "movie", tvdbId: 7, versionId: id };
 for (const invalid of [{ ...body, versionId: "bad" }, { ...body, versionId: false }, { ...body, edition: "extended" }]) assert.equal((await f.post(invalid)).status, 400);
 assert.equal(f.state.actions.length, 0);
 assert.equal((await f.post(body)).status, 200);
 assert.equal(f.state.actions[0][2], null); assert.equal(f.state.actions[0][3], id);
 assert.equal((await f.post({ ...body, versionId: null })).status, 200);
 assert.equal(f.state.actions[1][3], null);
});
