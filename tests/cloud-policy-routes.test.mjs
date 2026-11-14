import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { PolicyStorageError, policyStorageResponse } from "../modules/settings/cloud-policy-store.ts";
import * as httpProblem from "../modules/http/problem.ts";

class DomainError extends Error {}
function fixture(path) {
  const state = { actor: { id: "viewer" }, admin: true, fail: true, calls: [], queueFails: false };
  const error = new PolicyStorageError(); error.message = "private SDK credential=fixture-secret";
  const run = async (name, result) => { state.calls.push(name); if (state.fail) throw error; return result; };
  const dependencies = {
    "@/modules/settings/cloud-policy-store": { policyStorageResponse, cloudPolicyEnabled: () => true },
    "@/modules/accounts/supabase-server": { getNoviUser: async () => state.actor },
    "@/modules/accounts/roles": { isAdmin: actor => Boolean(actor && state.admin) },
    "@/modules/runtime": { getRuntimeBindings: () => ({ DB: { prepare() { return { bind() { return { all: async () => ({ results: [] }) }; } }; } } }) },
    "@/modules/persistence": { ensureNoviSchema: async () => undefined },
    "@/modules/library/settings": { getLibrarySettings: async () => ({ keepDefault: "none" }) },
    "@/modules/indexers/store": { IndexerStoreError: DomainError, listSanitizedConfigurations: () => run("indexers", []), saveIndexerConfiguration: () => run("save-indexer"), deleteIndexerConfiguration: () => run("delete-indexer"), setIndexerEnabled: () => run("toggle-indexer") },
    "@/modules/indexers/client": { IndexerClientError: DomainError },
    "@/modules/indexers/search": { searchConfiguredIndexers: () => run("search", { results: [], providers: [] }) },
    "@/modules/profiles/search-profiles": { SearchProfileError: DomainError, listSearchProfiles: () => run("profiles", []), updateSearchProfile: () => run("save-profile", {}), updateSearchProfiles: () => run("save-profiles", []) },
    "@/modules/profiles/account-streaming-profile": { readAccountStreamingProfile: async () => ({ preset: "balanced" }) },
    "@/modules/library/retention": { RetentionError: DomainError, listRetentionPolicies: () => run("retention", []), setRetentionPolicy: input => run("save-retention", { ...input, id: "policy" }) },
    "@/modules/acquisition/service": { enqueueRetention: async () => { state.calls.push("enqueue"); if (state.queueFails) throw Error("Queue offline"); return { enqueued: 1 }; } },
  };
  const context = { exports: {}, Response, Request, URL, Number, require(name) { if (name === "@/modules/http/problem") return httpProblem; assert.ok(name in dependencies, `Unexpected dependency ${name}`); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(`../app/api/v1/${path}/route.ts`, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  const invoke = (method, body) => context.exports[method](new Request("https://novi.test/?id=fixture-indexer&query=movie&tvdbId=77&mediaType=movie", { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) }));
  return { state, invoke };
}

test("policy routes return safe retryable failures rather than defaults or SDK credentials", async () => {
  const cases = [
    ["indexers/configurations", "GET"], ["indexers/configurations", "POST", { id: "fixture-indexer" }],
    ["indexers/configurations", "DELETE"], ["indexers/configurations", "PATCH", { id: "fixture-indexer", enabled: false }],
    ["indexers/health", "GET"], ["indexers/search", "GET"], ["profiles/search", "GET"],
    ["profiles/search", "PUT", { profileId: "balanced", quality: 50, efficientSize: 60 }],
    ["library/retention", "GET"], ["library/retention", "PUT", { tvdbId: 77, mediaType: "movie", scope: "title", keep: false, title: "Movie" }],
  ];
  for (const [path, method, body] of cases) {
    const response = await fixture(path).invoke(method, body);
    assert.equal(response.status, 503, `${method} ${path}`);
    assert.equal(response.headers.get("retry-after"), "5");
    assert.doesNotMatch(await response.text(), /fixture-secret|private SDK/);
  }
});

test("policy mutations enforce actor/admin checks before storage", async () => {
  for (const [path, method, body] of [["indexers/configurations", "POST", {}], ["profiles/search", "PUT", {}], ["library/retention", "PUT", {}]]) {
    const f = fixture(path); f.state.actor = null;
    assert.ok([401, 403].includes((await f.invoke(method, body)).status)); assert.equal(f.state.calls.length, 0);
    f.state.actor = { id: "viewer" }; f.state.admin = false;
    assert.equal((await f.invoke(method, body)).status, 403); assert.equal(f.state.calls.length, 0);
  }
});

test("saved retention remains durable when immediate queueing is temporarily unavailable", async () => {
  const f = fixture("library/retention"); f.state.fail = false; f.state.queueFails = true;
  const response = await f.invoke("PUT", { tvdbId: 77, mediaType: "movie", scope: "title", keep: true, title: "Movie" });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).enqueued, 0);
  assert.deepEqual(f.state.calls, ["save-retention", "enqueue"]);
});
