import * as deploymentProfile from "../modules/deployment/profile.ts";
import * as deploymentCapabilities from "../modules/deployment/capabilities.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as httpProblem from "../modules/http/problem.ts";

function compile(path, dependencies = {}) {
  const context = { exports: {}, Response, Request, URL, URLSearchParams, require(name) { if (name.includes("/deployment/server-store")) return { serverStoreConfigured: () => true }; if (name === "@/modules/http/problem") return httpProblem; if (name.includes("/deployment/profile")) return deploymentProfile; if (name.includes("/deployment/capabilities")) return deploymentCapabilities;
    assert.ok(name in dependencies, `Unexpected dependency ${name}`); return dependencies[name];
  } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return context.exports;
}

test("watch resolution registers and validates cloud sources without SQLite and honors cloud settings", async () => {
  const calls = []; let enabled = true; let owner = "item_movie_tvdb_10"; let outage = false;
  const target = compile("../app/watch/playback-target.ts");
  const route = compile("../modules/playback/watch-props.ts", {
    "../torbox/playback-settings": { loadTorBoxPlaybackSettings: async db => { assert.equal(db, undefined); return { directStreamingEnabled: enabled }; } },
    "@/app/watch/playback-target": target,
    "@/modules/runtime": { getRuntimeBindings: () => ({}) },
    "@/modules/torbox/client": { TorBoxClient: class { async getDownload(id) { assert.equal(id,25); calls.push("download"); return { id: 25, files: [{ id: 2, name: "Movie.mp4" }] }; } } },
    "@/modules/media-sources/transient-registration": { registerTorboxPlaybackSource: async (db, input) => { assert.equal(db, undefined); assert.equal(input.fileName, "Movie.mp4"); calls.push("register"); if (outage) throw new Error("unavailable"); return "item_movie_tvdb_10"; } },
    "@/modules/library/playback-compatibility": {}, "@/modules/my-content/library": {},
    "../media-sources/cloud-store.ts": { cloudSourcesEnabled: () => true, sourceByProviderKey: async (db, provider, key) => { assert.equal(db, undefined); assert.equal(provider, "torbox"); assert.equal(key, "25:2"); return { id: "source_torbox_25_2", item_id: owner }; } },
  });
  const href = "/watch/25/2?tvdbId=10&mediaType=movie&name=Movie";
  const resolved = await route.resolveWatchPlayback(href);
  assert.equal(resolved.canonicalItemId, owner); assert.equal(resolved.sourceId, "source_torbox_25_2"); assert.deepEqual(calls, ["download", "register"]);
  enabled = false;
  assert.equal((await route.resolveWatchPlayback(href + "&resumeSource=1")).torboxDirectStreamingEnabled, false);
  owner = "item_movie_tvdb_99";
  await assert.rejects(route.resolveWatchPlayback(href + "&resumeSource=1"), /no longer available/);
  outage = true; await assert.rejects(route.resolveWatchPlayback(href), /unavailable/);
});

test("direct selection uses cloud device/settings without SQLite and retains inspection", async () => {
  const path = "../app/api/v1/acquisition/watch/route.ts";
  const dependencies = {};
  for (const match of readFileSync(new URL(path, import.meta.url), "utf8").matchAll(/from "([^"]+)"/g)) dependencies[match[1]] = {};
  let enabled = true; let registered = true; let inspections = 0; const selections = [];
  class Failure extends Error { constructor(message, status, code) { super(message); this.status = status; this.code = code; } }
  const select = async input => { selections.push(input); return { state: "ready", streamHref: "/watch/25/2" }; };
  Object.assign(dependencies, {
    "@/modules/runtime": { getRuntimeBindings: () => ({}) },
    "@/modules/accounts/supabase-server": { getNoviUser: async () => ({ id: "viewer" }) },
    "@/modules/profiles/account-streaming-profile": { readAccountStreamingProfile: async () => ({ hdrPreference: "auto" }), StreamingProfileError: Failure },
    "@/modules/devices/registration": { getDevice: async (db, user) => { assert.equal(db, undefined); assert.equal(user, "viewer"); return registered ? { profile: { directPlayProfiles: [{ videoCodecs: ["h264"] }], maxStreamingBitRate: 1000 } } : null; } },
    "@/modules/torbox/playback-settings": { loadTorBoxPlaybackSettings: async db => { assert.equal(db, undefined); return { directStreamingEnabled: enabled }; } },
    "@/modules/playback/settings": { loadPlaybackSettings: async () => ({ maximumBitRate: 500 }) },
    "@/modules/acquisition/service": { AcquisitionError: Failure, inspectTorBoxWatch: select },
    "@/modules/acquisition/watch-trace": {},
    "@/modules/acquisition/hdr-verification": { verifyWatchDynamicRange: async (state, input) => { inspections++; assert.equal(input.hdrCapabilities.maxBitRate, 500); return state; } },
  });
  // Error handling must not hide an unexpected dependency or authorization failure.
  for (const key of Object.keys(dependencies)) {
    if (key.endsWith("/transient-errors")) dependencies[key] = { acquisitionTransientFailure: () => null };
    if (key.endsWith("/torbox/client")) dependencies[key] = { TorBoxClientError: Failure };
    if (key.endsWith("/library/client")) dependencies[key] = { LocalLibraryError: Failure };
    if (key.endsWith("/indexers/client")) dependencies[key] = { IndexerClientError: Failure };
  }
  const route = compile(path, dependencies);
  const request = (download = false) => route.POST(new Request("https://novi.test/watch", { method: "POST", body: JSON.stringify({ tvdbId: 10, mediaType: "movie", title: "Movie", phase: "torbox", directOnly: true, download, deviceId: "device_" + "a".repeat(32) }) }));
  assert.equal((await request()).status, 200); assert.equal(selections[0].directOnly, true); assert.equal(inspections, 1);
  enabled = false; assert.equal((await request()).status, 200); assert.equal(selections[1].directOnly, false);
  assert.equal((await request(true)).status, 200); assert.equal(selections[2].directOnly, true, "downloads must remain direct when streaming is routed through Novi");
  registered = false; assert.equal((await request(true)).status, 403); assert.equal(selections.length, 3);
});
