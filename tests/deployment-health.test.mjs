import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { readFileSync } from "node:fs";
import { hostedDeployment } from "../modules/deployment/profile.ts";

test("only the generated preview and production profiles count as hosted", () => {
  assert.equal(hostedDeployment({}), false);
  assert.equal(hostedDeployment({ NOVI_DEPLOYMENT_ENVIRONMENT: "preview" }), true);
  assert.equal(hostedDeployment({ NOVI_DEPLOYMENT_ENVIRONMENT: "production" }), true);
  for (const value of ["", "Production", "staging", "preview "]) assert.equal(hostedDeployment({ NOVI_DEPLOYMENT_ENVIRONMENT: value }), false);
});

function fixture() {
  const env = { NOVI_CONFIG_ENCRYPTION_KEY: "test-only-key" };
  const calls = [];
  const state = { settingsFailure: false, torboxFailure: false };
  const dependencies = {
    "../playback/settings.ts": { loadPlaybackSettings: async database => { assert.equal(database, undefined); calls.push("cloud-settings"); if (state.settingsFailure) throw Error("Cloud settings unavailable."); return { preferConservativeFormats: true }; } },
    "../torbox/client.ts": { TorBoxClient: class { async health() { calls.push("torbox"); if (state.torboxFailure) throw Error("TorBox unavailable."); } } },
  };
  const context = { exports: {}, process: { env }, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../modules/observability/health.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return { env, calls, state, health: context.exports.systemHealth };
}

test("health checks settings and TorBox and ignores a poisoned D1 binding", async () => {
  for (const database of [undefined, { prepare() { assert.fail("Health accessed D1"); } }]) {
    const f = fixture(), result = await f.health(database);
    assert.equal(result.ready, true); assert.equal(result.status, "healthy");
    assert.deepEqual(f.calls, ["cloud-settings", "torbox"]);
    assert.deepEqual(Array.from(result.dependencies, dependency => dependency.key), ["cloud-configuration", "source-torbox"]);
    assert.ok(result.dependencies.every(dependency => dependency.required));
  }
});

test("health fails closed for absent encryption or provider failures", async () => {
  for (const mutate of [f => { delete f.env.NOVI_CONFIG_ENCRYPTION_KEY; }, f => { f.state.settingsFailure = true; }, f => { f.state.torboxFailure = true; }]) {
    const f = fixture(); mutate(f); const result = await f.health();
    assert.equal(result.ready, false); assert.equal(result.status, "unavailable");
  }
});
