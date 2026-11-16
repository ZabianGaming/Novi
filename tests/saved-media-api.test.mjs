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
      setSavedMediaDefault: async (...args) => state.actions.push(["default", ...args]),
      removeSavedMedia: async (...args) => state.actions.push(["remove", ...args]),
    },
    "@/modules/torbox/client": { TorBoxClientError: class extends Error {}, TorBoxClient: class {} },
    "@/modules/acquisition/saved-media-management": {
      saveManualMappings: async (...args) => { state.actions.push(["save", ...args]); return 1; },
      importManualMagnet: async value => { state.actions.push(["import", value]); return { ready: false }; },
    },
  };
  const context = { exports: {}, Response, URL, AbortSignal, TextDecoder, Uint8Array,
    require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(`../app/api/v1/${viewerRoute ? "library" : "admin"}/saved-versions/route.ts`, import.meta.url), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return { state, get: query => context.exports.GET(new Request(`https://novi.test/api/v1/${viewerRoute ? "library" : "admin"}/saved-versions?${query}`)),
    post: body => context.exports.POST(new Request("https://novi.test/api/v1/admin/saved-versions", { method: "POST", body: JSON.stringify(body) })) };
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
