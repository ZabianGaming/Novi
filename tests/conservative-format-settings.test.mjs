import * as deploymentProfile from "../modules/deployment/profile.ts";
import * as deploymentCapabilities from "../modules/deployment/capabilities.ts";
import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { normalizePlaybackSettings, DEFAULT_PLAYBACK_SETTINGS } from "../modules/playback/settings.ts";
import * as httpProblem from "../modules/http/problem.ts";

function compile(path, dependencies) {
  const context = { exports: {}, Response, require: name => { if (name === "@/modules/http/problem") return httpProblem; if (name.includes("/deployment/profile")) return deploymentProfile; if (name.includes("/deployment/capabilities")) return deploymentCapabilities; assert.ok(name in dependencies, name); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return context.exports;
}
test("conservative formats default on, preserve explicit false, and never accept false-like strings", () => {
  for (const value of [undefined, {}, { preferConservativeFormats: "false" }, { preferConservativeFormats: null }]) assert.equal(normalizePlaybackSettings(value).preferConservativeFormats, true);
  assert.equal(normalizePlaybackSettings({ preferConservativeFormats: false }).preferConservativeFormats, false);
});
test("format preference API is admin-only, validates partial writes and preserves encoder settings", async () => {
  let user = null, cloud = true, unavailable = false, writes = 0;
  let stored = { ...DEFAULT_PLAYBACK_SETTINGS, maximumBitRate: 12345678, maximumTranscodes: 7 };
  class Failure extends Error { status = 503; code = "settings_storage_unavailable"; }
  const route = compile("../app/api/v1/admin/playback/settings/route.ts", {
    "@/modules/settings/server-configuration": { configurationStoreConfigured: () => cloud, ConfigurationStorageError: Failure, writeServerConfiguration: async (_db, values) => { writes++; stored = JSON.parse(Object.values(values)[0]); } },
    "@/modules/accounts/roles": { isAdmin: value => value.admin },
    "@/modules/accounts/supabase-server": { getNoviUser: async () => user },
    "@/modules/playback/settings": { normalizePlaybackSettings, PLAYBACK_SETTINGS_KEY: "playback.architecture.settings", loadPlaybackSettings: async () => { if (unavailable) throw new Failure("Storage unavailable"); return stored; } },
    "@/modules/runtime": { getRuntimeBindings: () => ({}) },
  });
  const request = body => new Request("https://novi.test/settings", { method: "PATCH", body: JSON.stringify(body) });
  assert.equal((await route.PATCH(request({ preferConservativeFormats: false }))).status, 401);
  user = { admin: false }; assert.equal((await route.PATCH(request({ preferConservativeFormats: false }))).status, 403);
  assert.equal(writes, 0); user = { admin: true };
  for (const body of [{}, [], { preferConservativeFormats: "false" }, { preferConservativeFormats: false, maximumTranscodes: 1 }]) assert.equal((await route.PATCH(request(body))).status, 400);
  const response = await route.PATCH(request({ preferConservativeFormats: false }));
  assert.equal(response.status, 200); assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(stored.preferConservativeFormats, false); assert.equal(stored.maximumTranscodes, 7); assert.equal(stored.maximumBitRate, 12345678);
  assert.equal((await route.PUT(request({ cacheHours: 12 }))).status, 200);
  assert.equal(stored.preferConservativeFormats, false, "older encoder clients must not reset the new toggle");
  unavailable = true; assert.equal((await route.GET()).status, 503);
  cloud = false; assert.equal((await route.PATCH(request({ preferConservativeFormats: true }))).status, 503);
});

test("server-side selection reads the saved preference instead of accepting a client override", async () => {
  let enabled = true;
  const dependencies = {
    "../torbox/client": { TorBoxClient: class { async supportsWebStreaming() { return false; } } },
    "../profiles/streaming-profile": { normalizeStreamingProfile: value => value, STREAMING_PRESETS: [] },
    "../playback/settings.ts": { loadPlaybackSettings: async () => ({ preferConservativeFormats: enabled }) },
    "../profiles/search-profiles": { getPlaybackQuality: async () => ({ quality: 70, efficientSize: 60 }) },
    "../runtime": { getRuntimeBindings: () => ({}), databaseBinding: () => null, mediaBinding: () => null },
    "./version-store": { versionItemKey: () => null },
  };
  const source = readFileSync(new URL("../modules/acquisition/service.ts", import.meta.url), "utf8") + "\nexport { playbackSelection };";
  const context = { exports: {}, require: name => name === "@/modules/http/problem" ? httpProblem : name.includes("/deployment/profile") ? deploymentProfile : name.includes("/deployment/capabilities") ? deploymentCapabilities : dependencies[name] ?? {} };
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  const input = { directOnly: true, streamingProfile: { preset: "balanced" }, preferConservativeFormats: false };
  assert.equal((await context.exports.playbackSelection(input)).preferConservativeFormats, true);
  enabled = false;
  const result = await context.exports.playbackSelection({ ...input, preferConservativeFormats: true });
  assert.equal(result.preferConservativeFormats, false); assert.ok(!result.preferCompatible);
  assert.equal((await context.exports.playbackSelection({ ...input, preferCompatible: true })).preferCompatible, true, "explicit compatible download/recovery choices remain available");
  assert.equal((await context.exports.playbackSelection({ ...input, providerStreaming: true })).providerStreaming, false, "a client cannot grant itself provider streaming eligibility");
});
