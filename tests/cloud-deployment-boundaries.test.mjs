import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { preventIndirectTextFieldFocus } from "../app/settings/text-field-focus.ts";
import { deploymentCapabilities } from "../modules/deployment/capabilities.ts";
import { getRuntimeBindings } from "../modules/runtime.ts";
import { returnTo } from "../modules/security/return-to.ts";
import { getSupabaseAuthConfiguration } from "../modules/accounts/supabase-config.ts";
import * as httpProblem from "../modules/http/problem.ts";

async function cloud(run) {
  const values = { NOVI_DEPLOYMENT_ENVIRONMENT: "preview", NOVI_CLOUD_MAINTENANCE_ENABLED: "false", SUPABASE_URL: "https://fixture.example", SUPABASE_SECRET_KEY: "fixture", NOVI_SERVER_ID: "fixture" };
  const previous = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  const bindings = globalThis.__NOVI_RUNTIME_BINDINGS__, fetcher = globalThis.fetch;
  Object.assign(process.env, values);
  try { await run(); } finally {
    globalThis.__NOVI_RUNTIME_BINDINGS__ = bindings; globalThis.fetch = fetcher;
    for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}



test("hosted Workers ignore poisoned D1 bindings and the test sign-in bypass", () => cloud(async () => {
  const poison = new Proxy({}, { get() { assert.fail("D1 was accessed"); } });
  globalThis.__NOVI_RUNTIME_BINDINGS__ = { DB: poison };
  assert.equal(getRuntimeBindings().DB, undefined);
  assert.equal(getSupabaseAuthConfiguration().testMode, false, "a hosted Worker cannot enable the test sign-in bypass");
}));

test("request proxy checks user authentication and origin", () => cloud(async () => {
  let authenticated = false;
  const dependencies = {
    "./modules/accounts/supabase-config": { getSupabaseAuthConfiguration: () => ({ configured: true, url: "https://fixture.example", publishableKey: "fixture", ownerEmail: "owner@example.test", serverId: "fixture" }) },
    "./modules/security/request-policy": { requestGuard: request => request.headers.has("x-hostile") ? new Response(null, { status: 403 }) : null },
    "./modules/security/return-to": { returnTo },
    "next/server": { NextResponse: { next: () => new Response(null) } },
    "@supabase/ssr": { createServerClient: () => ({ auth: { getClaims: async () => ({ data: { claims: authenticated ? { sub: "viewer", email: "owner@example.test" } : null } }) } }) },
  };
  const context = { exports: {}, Response, crypto, require(name) { if (name === "@/modules/http/problem") return httpProblem; assert.ok(name in dependencies, name); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../proxy.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context);
  const request = (path, hostile = false) => ({ url: `https://novi.test${path}`, nextUrl: new URL(`https://novi.test${path}`), method: "GET", cookies: { getAll: () => [] }, headers: new Headers(hostile ? { "x-hostile": "1" } : {}) });
  assert.equal((await context.exports.proxy(request("/api/v1/library/saved-versions"))).status, 401);
  authenticated = true;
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
    react: { createContext: () => ({ Provider: "context" }), useContext: () => "tasks", useEffect() {}, useRef: () => ({ current: null }), useSyncExternalStore: () => "tasks" },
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
  assert.ok(!hrefs.includes("#playback-transcoding"), "Novi no longer converts media, so it has no transcoding pane");
  for (const pane of ["tasks"]) {
    assert.ok(!hrefs.includes(`#${pane}`));
    assert.equal(context.exports.SettingsPanel({ id: pane, children: "must never mount" }), null);
  }
  assert.equal(tree.props.value, "overview", "old local hash opens a supported pane");
  process.env.NOVI_CLOUD_MAINTENANCE_ENABLED = "true";
  hrefs.length = 0; walk(context.exports.SettingsWorkspace({ children: "content" }));
  assert.ok(hrefs.includes("#tasks"));
  assert.notEqual(context.exports.SettingsPanel({ id: "tasks", children: "cloud tasks" }), null);
}));



test("subtitle lookup never extracts embedded tracks and checks the TorBox sidecar first", () => cloud(async () => {
  const dependencies = {
    "@/modules/deployment/server-store": { serverStoreConfigured: () => true },
    "@/modules/subtitles/client": { subtitleFromTorBox: async () => "WEBVTT\n\n", SubtitleProviderError: class extends Error {} },
    "@/modules/subtitles/config": { getSubtitleConfiguration: () => ({ configured: false }) },
    "@/modules/subtitles/subdl": {},
    "@/modules/subtitles/resolver": { resolveProviderSubtitle: () => assert.fail("Providers are not configured") },
    "@/modules/subtitles/cache-store": { supabaseSubtitleCache: () => null, readSubtitleCache: async () => null, saveSubtitleTrack: async () => undefined, saveSubtitleMiss: async () => undefined },
    "@/modules/torbox/client": { TorBoxClient: class { async getDownload() { return { name: "Example" }; } async getEnglishSubtitleSource() { return { url: "https://cdn.example/subtitle", format: "srt" }; } } },
    "@/modules/observability/report-failure": { reportFailure: async () => {} },
  };
  const context = { exports: {}, Response, URL, fetch, require(name) { if (name === "@/modules/http/problem") return httpProblem; assert.ok(name in dependencies, name); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/api/v1/subtitles/english/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context);
  const response = await context.exports.GET(new Request("https://novi.test/api/v1/subtitles/english?title=Example&mediaType=movie&torrentId=1&fileId=0"));
  assert.equal(response.status, 200); assert.equal(response.headers.get("x-novi-subtitle-source"), "torbox-sidecar");
  assert.match(response.headers.get("x-novi-subtitle-attempts") ?? "", /embedded:skipped/);
}));
