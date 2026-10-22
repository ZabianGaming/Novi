import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { readFileSync } from "node:fs";
import { deploymentMode, assertCloudOperationalStores, CLOUD_OPERATIONAL_STORES } from "../modules/deployment/profile.ts";

test("deployment mode is explicit, defaults to local with Supabase, and rejects invalid settings", () => {
  const cloudStores = Object.fromEntries(CLOUD_OPERATIONAL_STORES.map(key => [key, "supabase"]));
  assert.equal(deploymentMode(cloudStores), "local");
  assert.equal(deploymentMode({ NOVI_DEPLOYMENT_MODE: "cloud" }), "cloud");
  for (const value of ["", "automatic", "Cloud", "cloud "]) assert.throws(() => deploymentMode({ NOVI_DEPLOYMENT_MODE: value }), /must be local or cloud/);
  assert.doesNotThrow(() => assertCloudOperationalStores(cloudStores));
  for (const key of CLOUD_OPERATIONAL_STORES) {
    assert.throws(() => assertCloudOperationalStores({ ...cloudStores, [key]: "local" }), error => error.message.includes(key));
  }
});

function fixture(cloud = false) {
  const env = cloud ? { ...Object.fromEntries(CLOUD_OPERATIONAL_STORES.map(key => [key, "supabase"])), NOVI_DEPLOYMENT_MODE: "cloud", NOVI_CONFIG_ENCRYPTION_KEY: "test-only-key" } : {};
  const calls = [];
  const state = { settingsFailure: false, torboxFailure: false, workerFailure: false, direct: true };
  const dependencies = {
    "../deployment/profile.ts": { deploymentMode: () => deploymentMode(env), assertCloudOperationalStores: () => assertCloudOperationalStores(env) },
    "../library/client.ts": { LocalLibraryClient: class { async health() { calls.push("worker"); if (state.workerFailure) throw Error("Worker unavailable."); } } },
    "../persistence.ts": { ensureNoviSchema: async () => { calls.push("schema"); } },
    "../media-sources/default-manager.ts": { defaultMediaSourceProviders: () => { calls.push("providers"); return [{ providerId: "torbox", health: async () => ({ status: "healthy" }) }]; } },
    "../torbox/playback-settings.ts": { loadTorBoxPlaybackSettings: async database => { assert.equal(database, undefined); calls.push("cloud-settings"); if (state.settingsFailure) throw Error("Cloud settings unavailable."); return { directStreamingEnabled: state.direct }; } },
    "../torbox/client.ts": { TorBoxClient: class { async health() { calls.push("torbox"); if (state.torboxFailure) throw Error("TorBox unavailable."); } } },
  };
  const context = { exports: {}, process: { env }, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../modules/observability/health.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return { env, calls, state, health: context.exports.systemHealth };
}

test("cloud health works without D1 or worker and ignores a poisoned local binding", async () => {
  for (const database of [undefined, { prepare() { assert.fail("Cloud health accessed D1"); } }]) {
    const f = fixture(true), result = await f.health(database);
    assert.equal(result.ready, true); assert.equal(result.status, "healthy");
    assert.deepEqual(f.calls, ["cloud-settings", "torbox"]);
    assert.deepEqual(Array.from(result.dependencies, dependency => dependency.key), ["cloud-configuration", "source-torbox"]);
    assert.ok(result.dependencies.every(dependency => dependency.required));
  }
});

test("cloud health fails closed for wrong stores, absent encryption, provider failures or disabled direct playback", async () => {
  for (const mutate of [f => { f.env.NOVI_POLICY_STORE = "local"; }, f => { delete f.env.NOVI_CONFIG_ENCRYPTION_KEY; }, f => { f.state.settingsFailure = true; }, f => { f.state.direct = false; }, f => { f.state.torboxFailure = true; }]) {
    const f = fixture(true); mutate(f); const result = await f.health();
    assert.equal(result.ready, false); assert.equal(result.status, "unavailable");
    assert.ok(!f.calls.includes("worker") && !f.calls.includes("schema") && !f.calls.includes("providers"));
  }
  const f = fixture(); f.env.NOVI_DEPLOYMENT_MODE = "typo";
  assert.equal((await f.health()).ready, false); assert.deepEqual(f.calls, []);
});

test("local health still requires the local database and media worker even with Supabase stores", async () => {
  const f = fixture(); Object.assign(f.env, Object.fromEntries(CLOUD_OPERATIONAL_STORES.map(key => [key, "supabase"])));
  assert.equal((await f.health()).ready, false, "absent DB is still a local readiness failure");
  const database = { prepare: () => ({ first: async () => { f.calls.push("local-query"); return { ready: 1 }; } }) };
  const healthy = await f.health(database); assert.equal(healthy.ready, true);
  assert.ok(f.calls.includes("schema") && f.calls.includes("worker") && f.calls.includes("local-query") && f.calls.includes("providers"));
  assert.ok(!f.calls.includes("cloud-settings"));
  f.state.workerFailure = true; assert.equal((await f.health(database)).ready, false);
});
