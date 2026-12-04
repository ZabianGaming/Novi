import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { TorBoxClient } from "../modules/torbox/client.ts";
import * as httpProblem from "../modules/http/problem.ts";

test("AirLock uses the full torrent quota, changes only the flag and verifies fresh account metadata", async () => {
  const previous = process.env.TORBOX_API_KEY; process.env.TORBOX_API_KEY = "test-private-key";
  try {
    let locked = false, writes = 0, usage = 20;
    const requests = [];
    const client = new TorBoxClient(async (url, init) => {
      requests.push([url, init]);
      assert.equal(init.headers.authorization, "Bearer test-private-key");
      let data;
      if (url.includes("user/stats")) data = { general: { airlock_storage_limit: 100, airlocked_downloads: usage } };
      else if (url.endsWith("edittorrent")) { const body = JSON.parse(init.body); assert.deepEqual(body, { torrent_id: 1, airlocked: !locked }); locked = body.airlocked; writes++; }
      else { assert.ok(url.includes("offset=0"), "single-ID lock metadata is stale"); data = [{ id: 1, name: "Movie pack", size: 60, download_finished: true, airlocked: locked, files: [{ id: 0, name: "movie.mp4", size: 10 }] }]; }
      return Response.json({ success: true, data });
    });
    assert.equal((await client.setAirlocked(1, true)).airlocked, true);
    await client.setAirlocked(1, true); assert.equal(writes, 1, "idempotent after confirmed save");
    assert.equal((await client.setAirlocked(1, false)).airlocked, false); assert.equal(writes, 2);
    usage = 50; await assert.rejects(client.setAirlocked(1, true), /full torrent size/); assert.equal(writes, 2, "cannot fit full pack despite episode fitting");
    assert.ok(requests.every(([url]) => !url.includes("requestdl")), "never downloads media bytes");
  } finally { if (previous === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previous; }
});

test("provider errors fail and delayed AirLock metadata stays explicitly pending", async () => {
  const previous = process.env.TORBOX_API_KEY; process.env.TORBOX_API_KEY = "test-private-key";
  try {
    for (const rejected of [false, true]) {
      const client = new TorBoxClient(async url => Response.json(url.endsWith("edittorrent") && rejected ? { success: false, detail: "AirLock quota exceeded" } : { success: true, data: url.includes("user/stats") ? { general: { airlock_storage_limit: 100, airlocked_downloads: 0 } } : [{ id: 1, name: "Movie", size: 10, download_finished: true, airlocked: false }] }));
      if (rejected) await assert.rejects(client.setAirlocked(1, true), /TorBox rejected the request/);
      else { const result = await client.setAirlocked(1, true); assert.equal(result.airlockPending, true); assert.equal(result.airlocked, false); }
    }
  } finally { if (previous === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previous; }
});

function routeFixture() {
  const state = { user: { id: "admin" }, admin: true, matches: true, writes: [] };
  const download = { id: 1, name: "Movie", size: 10, ready: true, airlocked: false };
  const dependencies = {
    "@/modules/accounts/roles": { isAdmin: () => state.admin },
    "@/modules/accounts/supabase-server": { getNoviUser: async () => state.user },
    "@/modules/acquisition/service": { matchingAirlockDownloads: downloads => state.matches ? downloads : [] },
    "@/modules/torbox/client": { TorBoxClientError: class extends Error {}, TorBoxClient: class {
      async getDownload() { return download; } async listDownloads() { return [download]; }
      async airlockUsage() { return { capacity: 100, used: 0 }; }
      async setAirlocked(id, value) { state.writes.push([id, value]); return { ...download, airlocked: value }; }
    } },
  };
  const context = { exports: {}, Response, require: name => { if (name === "@/modules/http/problem") return httpProblem; assert.ok(name in dependencies, name); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/api/v1/library/airlock/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return { state, request: (input = {}) => context.exports.POST(new Request("https://novi.test/api/v1/library/airlock", { method: "POST", body: JSON.stringify({ action: "save", title: { tvdbId: 1, name: "Movie", mediaType: "movie", year: "2000" }, target: { kind: "title" }, torrentId: 1, ...input }) })) };
}

test("AirLock route requires admin, validates scope, matches torrent identity, and sanitizes results", async () => {
  const f = routeFixture();
  f.state.user = null; assert.equal((await f.request()).status, 401);
  f.state.user = { id: "viewer" }; f.state.admin = false; assert.equal((await f.request()).status, 403);
  f.state.admin = true; assert.equal((await f.request({ torrentId: "1" })).status, 400);
  assert.equal((await f.request({ title: { tvdbId: 1, name: "Show", mediaType: "series" } })).status, 400);
  f.state.matches = false; assert.equal((await f.request()).status, 409); assert.equal(f.state.writes.length, 0);
  f.state.matches = true; const response = await f.request(); assert.equal(response.status, 200); assert.equal((await response.json()).download.airlocked, true);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  await f.request({ action: "release" }); assert.deepEqual(f.state.writes, [[1, true], [1, false]]);
  const status = await (await f.request({ action: "status" })).json(); assert.equal(status.used, 0); assert.equal(status.capacity, 100); assert.equal(status.candidate.ready, undefined);
});

export function airlockFixture(series = false, compact = false) {
  const slots = [], refs = [], effects = []; let index = 0, refIndex = 0, effectIndex = 0, locked = false, pending = 0, acquisitions = 0;
  const calls = []; const copy = { id: 1, name: "Teenage.Mutant.Ninja.Turtles.2014.1080p.BluRay.x264.YIFY.mp4", size: 1756677155, airlocked: true };
  const jsx = (type, props) => ({ type, props });
  const dependencies = {
    react: {
      useId: () => "fixture-airlock",
      useState: initial => { const slot = index++; if (!(slot in slots)) slots[slot] = initial; return [slots[slot], value => { slots[slot] = typeof value === "function" ? value(slots[slot]) : value; }]; },
      useRef: initial => refs[refIndex++] ?? (refs[refIndex - 1] = { current: initial }),
      useEffect: (effect, deps) => { const slot = effectIndex++; const old = effects[slot]; if (!old || deps.some((value, i) => value !== old.deps[i])) { old?.cleanup?.(); effects[slot] = { deps, cleanup: effect() }; } },
    },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "./title/title.module.css": { default: new Proxy({}, { get: (_, key) => `t_${key}` }) },
    "./title/title-action-bar.module.css": { default: new Proxy({}, { get: (_, key) => `a_${key}` }) },
    "./acquisition-client": { acquireWatch: async () => { acquisitions++; return "/watch/1/0"; } },
  };
  const modalDialog = { exports: {}, require: name => { assert.equal(name, "react"); return dependencies.react; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/use-modal-dialog.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, modalDialog);
  dependencies["./use-modal-dialog"] = modalDialog.exports;
  const environment = { exports: {}, AbortController, setTimeout: fn => setTimeout(fn, 0), clearTimeout, require: name => name === "@/modules/http/problem" ? httpProblem : dependencies[name], fetch: async (_url, init) => {
    const body = JSON.parse(init.body); calls.push(body);
    if (body.action !== "status") { locked = body.action === "save"; pending = 2; return Response.json({ pending: true }); }
    const visible = pending-- > 0 ? !locked : locked;
    return Response.json({ capacity: 1073741824000, used: visible ? copy.size : 0, saved: visible ? [copy] : [], candidate: copy });
  } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/airlock-controls.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText, environment);
  const title = { tvdbId: 316, mediaType: series ? "series" : "movie", name: "Teenage Mutant Ninja Turtles", year: "2014" };
  const episodes = series ? [{ kind: "episode", seasonNumber: 1, episodeNumber: 1, episodeName: "A long episode title for responsive verification" }] : [];
  const props = { title, target: episodes[0] ?? { kind: "title" }, episodes, compact };
  const render = () => { index = 0; refIndex = 0; effectIndex = 0; return environment.exports.AirlockControls(props); };
  const find = predicate => { const result = []; function walk(node) { if (!node || typeof node !== "object") return; if (Array.isArray(node)) return node.forEach(walk); if (predicate(node)) result.push(node); walk(node.props?.children); } walk(render()); return result; };
  render();
  return { render, find, calls, acquisitionCount: () => acquisitions, cleanup: () => effects.forEach(effect => effect.cleanup?.()) };
}

test("AirLock UI waits for provider confirmation, saves through normal acquisition and releases without acquiring", async () => {
  const f = airlockFixture();
  try {
    // Wait on the outcome rather than a fixed delay, so a busy machine cannot fail the test.
    const settled = async (condition) => { for (const started = Date.now(); !condition() && Date.now() - started < 3000;) await new Promise(resolve => setTimeout(resolve, 5)); };
    const button = () => f.find(node => node.props?.role === "switch")[0];
    await settled(() => button()?.props.disabled === false);
    assert.equal(button().props["aria-checked"], false); assert.equal(button().props.disabled, false);
    button().props.onClick(); await settled(() => button().props["aria-checked"] === true && f.calls.filter(call => call.action === "status").length >= 4);
    assert.equal(button().props["aria-checked"], true); assert.equal(f.acquisitionCount(), 1);
    assert.ok(f.calls.filter(call => call.action === "status").length >= 4, "polls stale metadata");
    button().props.onClick(); await settled(() => button().props["aria-checked"] === false && f.calls.some(call => call.action === "release"));
    assert.equal(button().props["aria-checked"], false); assert.equal(f.acquisitionCount(), 1);
    assert.deepEqual(f.calls.filter(call => call.action !== "status").map(call => [call.action, call.torrentId]), [["save", 1], ["release", 1]]);
  } finally { f.cleanup(); }
});

test("compact TorBox controls defer storage calls until interaction and expose size details on hover", async () => {
  const f = airlockFixture(true, true);
  try {
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(f.calls.length, 0);
    f.find(node => node.props?.["data-title-icon"] === "torbox")[0].props.onMouseEnter();
    f.render();
    await new Promise(resolve => setTimeout(resolve, 20));
    const icon = f.find(node => node.props?.["data-title-icon"] === "torbox")[0];
    assert.match(icon.props.title, /Full torrent:.*GiB.*AirLock:/s);
    assert.match(icon.props["aria-label"], /S1 E1/);
    assert.equal(f.acquisitionCount(), 0, "hover only reads storage status");
  } finally { f.cleanup(); }
});
