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
    },
    "@/modules/torbox/client": { TorBoxClientError: class extends Error {}, TorBoxClient: class {} },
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
  });
  const route = load(`../app/api/v1/${viewerRoute ? "library" : "admin"}/saved-versions/route.ts`, dependencies);
  return { state, get: query => route.GET(new Request(`https://novi.test/api/v1/${viewerRoute ? "library" : "admin"}/saved-versions?${query}`)),
    post: body => route.POST(new Request("https://novi.test/api/v1/admin/saved-versions", { method: "POST", body: JSON.stringify(body) })) };
}
test("saved version management authenticates administrators before reads or provider mutations", async () => {
  const f = fixture();
  f.state.user = null;
  assert.equal((await f.get("mode=account")).status, 401);
  assert.equal((await f.post({ action: "airlock", torrentId: 1, protect: true })).status, 401);
  f.state.user = { id: "viewer" }; f.state.admin = false;
  assert.equal((await f.get("mediaType=movie&tvdbId=1")).status, 403);
  assert.equal((await f.post({ action: "airlock", torrentId: 1, protect: true })).status, 403);
  assert.equal(f.state.actions.length, 0);
});
test("household viewers can list exact episode versions but cannot supply malformed catalog targets", async () => {
  const f = fixture(true); f.state.admin = false;
  const response = await f.get("mediaType=series&tvdbId=7&season=0&episode=1");
  assert.equal(response.status, 200); assert.equal(f.state.actions[0][1].season, 0);
  assert.equal((await f.get("mediaType=series&tvdbId=7&season=0")).status, 400);
  f.state.user = null; assert.equal((await f.get("mediaType=movie&tvdbId=7")).status, 401);
});

test("named defaults accept only a valid saved identity or explicit automatic selection", async () => {
 const f = fixture(), id = "11111111-1111-1111-1111-111111111111";
 const body = { action: "default", mediaType: "movie", tvdbId: 7, versionId: id };
 for (const invalid of [{ ...body, versionId: "bad" }, { ...body, versionId: false }, { ...body, versionId: undefined }]) assert.equal((await f.post(invalid)).status, 400);
 assert.equal(f.state.actions.length, 0);
 assert.equal((await f.post(body)).status, 200);
 assert.equal(f.state.actions[0][2], null); assert.equal(f.state.actions[0][3], id);
 assert.equal((await f.post({ ...body, versionId: null })).status, 200);
 assert.equal(f.state.actions[1][3], null);
});
