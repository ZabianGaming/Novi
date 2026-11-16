import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { preventIndirectTextFieldFocus } from "../app/settings/text-field-focus.ts";
import { CLOUD_OPERATIONAL_STORES } from "../modules/deployment/profile.ts";
import { cloudRequestGuard, requireLocalCapability, deploymentCapabilities, UnsupportedCloudFeatureError } from "../modules/deployment/capabilities.ts";
import { getRuntimeBindings } from "../modules/runtime.ts";
import { returnTo } from "../modules/security/return-to.ts";
import { LocalLibraryClient } from "../modules/library/client.ts";
import { getLocalLibraryConfiguration } from "../modules/library/config.ts";
import { loadTorBoxPlaybackSettings } from "../modules/torbox/playback-settings.ts";
import { getSupabaseAuthConfiguration } from "../modules/accounts/supabase-config.ts";
import * as httpProblem from "../modules/http/problem.ts";

async function cloud(run) {
  const values = { ...Object.fromEntries(CLOUD_OPERATIONAL_STORES.map(key => [key, "supabase"])), NOVI_DEPLOYMENT_MODE: "cloud", NOVI_CLOUD_MAINTENANCE_ENABLED: "false", NOVI_MEDIA_WORKER_URL: "http://127.0.0.1:3101", NOVI_MEDIA_WORKER_TOKEN: "fixture", SUPABASE_URL: "https://fixture.example", SUPABASE_SECRET_KEY: "fixture", NOVI_SERVER_ID: "fixture" };
  const previous = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  const bindings = globalThis.__NOVI_RUNTIME_BINDINGS__, fetcher = globalThis.fetch;
  Object.assign(process.env, values);
  try { await run(); } finally {
    globalThis.__NOVI_RUNTIME_BINDINGS__ = bindings; globalThis.fetch = fetcher;
    for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}

test("cloud request boundary rejects local endpoints and keeps supported flows available", () => cloud(async () => {
  for (const path of ["/api/v1/library/retention", "/api/v1/library/layout", "/api/v1/library/status", "/api/v1/library/assets/one/stream", "/api/v1/admin/backups/one/restore", "/api/v1/internal/network/discovery", "/api/v1/admin/network/settings", "/api/v1/admin/playback/transcodes", "/api/v1/admin/retention/preview", "/api/v1/downloads", "/api/v1/downloads/one/file", "/downloads/one/save", "/watch/local/one", "/api/v1/acquisition/requests/one", "/api/v1/acquisition/tick", "/api/v1/internal/tasks/tick", "/api/v1/admin/system/metrics", "/api/v1/playback/assets/one", "/api/v1/playback/torbox/1/0", "/api/v1/playback/torbox/1/0/hls/index.m3u8", "/api/v1/playback/sessions/one/stream", "/api/v1/playback/sessions/one/master.m3u8", "/api/v1/playback/sessions/one/hls/source/index.m3u8"]) {
    const response = cloudRequestGuard(`${path}/`);
    assert.equal(response?.status, 409, path);
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.match((await response.json()).type, /cloud_feature_unsupported$/);
  }
  for (const path of ["/api/v1/admin/tasks", "/api/v1/admin/task-runs/one", "/api/v1/internal/maintenance", "/browse", "/title/movie/1", "/watch/1/0", "/downloads", "/api/v1/downloads/direct", "/api/v1/library/airlock", "/api/v1/acquisition/watch", "/api/v1/acquisition/versions", "/api/v1/playback/resolve", "/api/v1/playback/resume", "/api/v1/items/one/playback-info", "/api/v1/playback/sessions/one", "/api/v1/playback/sessions/one/start", "/api/v1/playback/sessions/one/direct-url", "/api/v1/playback/progress", "/api/v1/watch-time", "/api/v1/subtitles/english", "/api/v1/devices", "/api/v1/indexers", "/api/v1/profiles/search", "/api/v1/admin/playback/settings"]) assert.equal(cloudRequestGuard(path), null, path);
  process.env.NOVI_DEPLOYMENT_MODE = "local";
  assert.equal(cloudRequestGuard("/api/v1/library/retention"), null);
  assert.doesNotThrow(requireLocalCapability);
}));

test("cloud permits the exact saved TorBox version lookup without opening local library routes", () => cloud(async () => {
  for (const path of ["/api/v1/library/saved-versions", "/api/v1/library/saved-versions/"]) assert.equal(cloudRequestGuard(path), null);
  for (const path of ["/api/v1/library/saved-versions/other", "/api/v1/library/saved-versions-extra", "/api/v1/library/status"]) assert.equal(cloudRequestGuard(path)?.status, 409);
}));

test("cloud ignores poisoned D1 bindings and refuses local-store misconfiguration", () => cloud(async () => {
  const poison = new Proxy({}, { get() { assert.fail("D1 was accessed"); } });
  globalThis.__NOVI_RUNTIME_BINDINGS__ = { DB: poison };
  assert.equal(getRuntimeBindings().DB, undefined);
  assert.equal(deploymentCapabilities().localMedia, false);
  assert.equal(getSupabaseAuthConfiguration().testMode, false, "a cloud host cannot enable the local test-auth bypass");
  for (const key of CLOUD_OPERATIONAL_STORES) {
    process.env[key] = "local";
    assert.throws(getRuntimeBindings, /requires Supabase/);
    process.env[key] = "supabase";
  }
  process.env.NOVI_DEPLOYMENT_MODE = "local";
  assert.equal(getRuntimeBindings().DB, poison);
}));

test("request proxy applies the cloud boundary after user authentication and origin checks", () => cloud(async () => {
  let authenticated = false;
  const dependencies = {
    "./modules/deployment/capabilities": { cloudRequestGuard },
    "./modules/accounts/supabase-config": { getSupabaseAuthConfiguration: () => ({ configured: true, url: "https://fixture.example", publishableKey: "fixture", ownerEmail: "owner@example.test", serverId: "fixture" }) },
    "./modules/security/request-policy": { requestGuard: request => request.headers.has("x-hostile") ? new Response(null, { status: 403 }) : null },
    "./modules/security/return-to": { returnTo },
    "next/server": { NextResponse: { next: () => new Response(null) } },
    "@supabase/ssr": { createServerClient: () => ({ auth: { getClaims: async () => ({ data: { claims: authenticated ? { sub: "viewer", email: "owner@example.test" } : null } }) } }) },
  };
  const context = { exports: {}, Response, crypto, require(name) { if (name === "@/modules/http/problem") return httpProblem; assert.ok(name in dependencies, name); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../proxy.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context);
  const request = (path, hostile = false) => ({ url: `https://novi.test${path}`, nextUrl: new URL(`https://novi.test${path}`), method: "GET", cookies: { getAll: () => [] }, headers: new Headers(hostile ? { "x-hostile": "1" } : {}) });
  assert.equal((await context.exports.proxy(request("/api/v1/library/layout"))).status, 401);
  assert.equal((await context.exports.proxy(request("/api/v1/library/saved-versions"))).status, 401);
  authenticated = true;
  assert.equal((await context.exports.proxy(request("/api/v1/library/layout"))).status, 409);
  assert.equal((await context.exports.proxy(request("/api/v1/library/airlock"))).status, 200);
  assert.equal((await context.exports.proxy(request("/api/v1/library/saved-versions"))).status, 200);
  assert.equal((await context.exports.proxy(request("/api/v1/library/airlock", true))).status, 403);
}));

test("cloud settings navigation omits local panes and stale local pane children never mount", () => cloud(async () => {
  const jsx = (type, props) => ({ type, props });
  const dependencies = {
    "../deployment-capabilities": { useDeploymentCapabilities: () => deploymentCapabilities() },
    "./settings-workspace.module.css": { default: {} },
    "./text-field-focus": { preventIndirectTextFieldFocus },
    react: { createContext: () => ({ Provider: "context" }), useContext: () => "library", useEffect() {}, useRef: () => ({ current: null }), useSyncExternalStore: () => "library" },
    "react/jsx-runtime": { jsx, jsxs: jsx },
  };
  const context = { exports: {}, require(name) { if (name === "@/modules/http/problem") return httpProblem; assert.ok(name in dependencies, name); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/settings/settings-workspace.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  const tree = context.exports.SettingsWorkspace({ children: "content" });
  assert.equal(tree.props.children.props.children[1].props.onClickCapture, preventIndirectTextFieldFocus, "settings keep their real direct-textbox focus handler");
  const hrefs = [];
  function walk(node) { if (!node || typeof node !== "object") return; if (Array.isArray(node)) return node.forEach(walk); if (node.type === "a") hrefs.push(node.props.href); walk(node.props?.children); }
  walk(tree);
  assert.ok(hrefs.includes("#torbox") && hrefs.includes("#profiles"));
  for (const pane of ["library", "network-connections", "playback-transcoding", "tasks", "backups"]) {
    assert.ok(!hrefs.includes(`#${pane}`));
    assert.equal(context.exports.SettingsPanel({ id: pane, children: "must never mount" }), null);
  }
  assert.equal(tree.props.value, "overview", "old local hash opens a supported pane");
  process.env.NOVI_CLOUD_MAINTENANCE_ENABLED = "true";
  hrefs.length = 0; walk(context.exports.SettingsWorkspace({ children: "content" }));
  assert.ok(hrefs.includes("#tasks"));
  assert.notEqual(context.exports.SettingsPanel({ id: "tasks", children: "cloud tasks" }), null);
}));

test("cloud worker client refuses operations before network access even with loopback configured", () => cloud(async () => {
  globalThis.fetch = () => assert.fail("Cloud invoked the local media worker");
  assert.equal(getLocalLibraryConfiguration().configured, false);
  const worker = new LocalLibraryClient();
  for (const operation of [() => worker.health(), () => worker.importStatus("one"), () => worker.configureStaging("C:/media"), () => worker.openSource({}), () => worker.remoteEnglishSubtitle({ sourceUrl: new URL("https://cdn.example/file") }), () => worker.downloadFile("owner", "one", null)]) {
    await assert.rejects(operation(), error => error instanceof UnsupportedCloudFeatureError && error.status === 409);
  }
}));

test("cloud direct setting overrides a saved local relay preference but still fails on storage outages", () => cloud(async () => {
  globalThis.fetch = async () => Response.json([{ key: "torbox.playback.directStreamingEnabled", value: "false" }]);
  assert.equal((await loadTorBoxPlaybackSettings()).directStreamingEnabled, true);
  globalThis.fetch = async () => new Response(null, { status: 503 });
  await assert.rejects(loadTorBoxPlaybackSettings(), /configuration|settings|storage/i);
}));

test("cloud subtitle lookup skips embedded worker extraction for stale clients without a direct flag", () => cloud(async () => {
  let workerCalls = 0;
  const dependencies = {
    "@/modules/deployment/profile": { deploymentMode: () => "cloud" },
    "@/modules/deployment/capabilities": { unsupportedCloudResponse: () => new Response(null, { status: 409 }) },
    "@/modules/subtitles/client": { subtitleFromTorBox: async () => "WEBVTT\n\n", SubtitleProviderError: class extends Error {} },
    "@/modules/subtitles/config": { getSubtitleConfiguration: () => ({ configured: false }) },
    "@/modules/subtitles/subdl": {},
    "@/modules/subtitles/resolver": { resolveProviderSubtitle: () => assert.fail("Providers are not configured") },
    "@/modules/subtitles/cache-store": { supabaseSubtitleCache: () => null, r2SubtitleCache: () => assert.fail("Cloud uses Supabase, not R2"), readSubtitleCache: async () => null, saveSubtitleTrack: async () => undefined, saveSubtitleMiss: async () => undefined },
    "@/modules/torbox/client": { TorBoxClient: class { async getDownload() { return { name: "Example" }; } async getEnglishSubtitleSource() { return { url: "https://cdn.example/subtitle", format: "srt" }; } } },
    "@/modules/runtime": { getRuntimeBindings: () => ({}) },
    "@/modules/library/client": { LocalLibraryClient: class { async remoteEnglishSubtitle() { workerCalls++; assert.fail("Worker extraction"); } } },
    "@/modules/torbox/stream-guard": { getGuardedTorBoxSource: () => assert.fail("Embedded source fetch") },
    "@/modules/observability/report-failure": { reportFailure: async () => {} },
  };
  const context = { exports: {}, Response, URL, fetch, require(name) { if (name === "@/modules/http/problem") return httpProblem; assert.ok(name in dependencies, name); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/api/v1/subtitles/english/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context);
  const response = await context.exports.GET(new Request("https://novi.test/api/v1/subtitles/english?title=Example&mediaType=movie&torrentId=1&fileId=0"));
  assert.equal(response.status, 200); assert.equal(response.headers.get("x-novi-subtitle-source"), "torbox-sidecar"); assert.equal(workerCalls, 0);
  assert.equal((await context.exports.GET(new Request("https://novi.test/api/v1/subtitles/english?title=Example&mediaType=movie&assetId=local"))).status, 409);
}));
