import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";

function fixture(versions = [], mediaType = "movie", fail = false) {
 const slots = []; let cursor = 0, effects = [], tree;
 const state = { versions, fail, calls: [], acquisitions: [] };
 const title = { mediaType, tvdbId: 1, name: "The Lord of the Rings", imdbId: "tt0120737" };
 let target = mediaType === "movie" ? { kind: "title" } : { kind: "episode", seasonNumber: 1, episodeNumber: 1 };
 const react = {
  useState: initial => { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], value => { slots[i] = typeof value === "function" ? value(slots[i]) : value; }]; },
  useRef: initial => { const i = cursor++; return slots[i] ??= { current: initial }; },
  useEffect: (fn, deps) => { const i = cursor++; if (!slots[i] || deps.some((value, j) => value !== slots[i].deps[j])) { slots[i]?.cleanup?.(); const record = { deps }; slots[i] = record; effects.push(() => { record.cleanup = fn(); }); } },
 };
 const jsx = (type, props) => ({ type, props });
 const dependencies = {
  react, "react/jsx-runtime": { jsx, jsxs: jsx },
  "./acquisition-client": { acquireWatch: async (_title, _target, _update, _signal, options) => { state.acquisitions.push(options); return "/watch/1/0"; }, contextFor: () => ({}) },
  "./playback-history": { playbackHref: href => href },
  "./watch/playback-launcher": { usePlaybackLauncher: () => ({ launch: async (_context, start) => start(() => {}) }) },
  "./use-modal-dialog": { useModalDialog() {} },
  "./saved-version-picker.module.css": { default: {} },
 };
 const context = { exports: {}, AbortController, URLSearchParams, fetch: async (url, init) => {
  state.calls.push({ url, init }); const payload = state.fail ? { detail: "Unavailable" } : { versions: state.versions, defaultEdition: null };
  return { ok: !state.fail, json: async () => payload };
 }, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } };
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/saved-version-picker.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText, context);
 function render() { cursor = 0; effects = []; tree = context.exports.SavedVersionPicker({ title, target, onMessage() {} }); effects.forEach(fn => fn()); }
 function nodes(node = tree) { if (!node || typeof node !== "object") return []; if (Array.isArray(node)) return node.flatMap(item => nodes(item)); return [node, ...(node.props?.children === undefined ? [] : nodes(node.props.children))]; }
 function text(node) { if (node == null || typeof node === "boolean") return ""; if (Array.isArray(node)) return node.map(text).join(""); return typeof node === "object" ? text(node.props?.children) : String(node); }
 function button(label) { return nodes().find(node => node.type === "button" && (node.props["aria-label"] ?? text(node)).startsWith(label)); }
 async function flush() { for (let i = 0; i < 10; i++) await Promise.resolve(); render(); }
 async function click(label) { assert.ok(button(label), label); await button(label).props.onClick(); render(); await flush(); }
 render(); return { state, button, nodes, flush, click, episode: number => { target = { kind: "episode", seasonNumber: 1, episodeNumber: number }; render(); } };
}
const extended = { id: "saved", edition: "extended", file_path: "Film.Extended.mp4", label: "Extended 1080p" };

test("Select version stays hidden without manual files, including formerly seeded LOTR titles", async () => {
 const f = fixture(); assert.equal(f.button("Select version"), undefined); await f.flush();
 assert.equal(f.button("Select version"), undefined); assert.equal(f.state.calls.length, 1);
 assert.match(f.state.calls[0].url, /saved-versions/); assert.equal(f.state.acquisitions.length, 0);
 const failed = fixture([], "movie", true); await failed.flush(); assert.equal(failed.button("Select version"), undefined);
});

test("one click on each saved version plays that exact file without changing preferences", async () => {
 const f = fixture([extended, { ...extended, id: "4k", label: "Extended 4K", file_path: "Film.4K.mkv" }]); await f.flush();
 assert.equal(f.button("Select version").props["aria-haspopup"], "dialog");
 await f.click("Select version"); assert.ok(f.button("Extended 1080p")); assert.ok(f.button("Extended 4K"));
 assert.equal(f.nodes().filter(node => node.type === "li").length, 2);
 assert.equal(f.nodes().some(node => node.type === "details" || node.type === "summary"), false);
 assert.equal(f.button("Play Standard"), undefined);
 assert.ok(f.nodes().some(node => node.type === "image" && node.props.href === "/icons/select-version-minimal.png"));
 await f.click("Extended 4K");
 assert.equal(f.state.acquisitions[0].savedVersionId, "4k"); assert.equal(f.state.acquisitions[0].edition, undefined); assert.equal(f.state.acquisitions[0].resume, false);
 assert.equal(f.button("Select version").props["aria-expanded"], false);
 assert.ok(f.state.calls.every(call => !call.init.method || call.init.method === "GET"));
});

test("saved standard and unspecified files remain explicitly selectable", async () => {
 for (const edition of ["theatrical", "unknown"]) { const f = fixture([{ ...extended, edition }]); await f.flush(); assert.ok(f.button("Select version")); await f.click("Select version"); assert.ok(f.button("Extended 1080p")); }
});

test("episode changes hide the previous episode's choice and recheck exact coverage", async () => {
 const f = fixture([extended], "series"); await f.flush(); assert.ok(f.button("Select version"));
 f.state.versions = []; f.episode(2); assert.equal(f.button("Select version"), undefined); await f.flush();
 assert.equal(f.button("Select version"), undefined); assert.match(f.state.calls.at(-1).url, /season=1&episode=2/);
});

test("opening refreshes removed mappings without losing the dialog's close action", async () => {
 const f = fixture([extended]); await f.flush(); f.state.versions = []; await f.click("Select version");
 assert.equal(f.button("Select version"), undefined); assert.ok(f.button("Close")); assert.equal(f.button("Extended 1080p"), undefined);
 assert.equal(f.button("Play Standard / theatrical"), undefined);
});

test("the compact chooser closes on backdrop clicks and keeps internal clicks open", async () => {
 const f = fixture([extended]); await f.flush(); await f.click("Select version");
 const dialog = f.nodes().find(node => node.type === "dialog");
 const element = { getBoundingClientRect: () => ({ left: 100, right: 500, top: 100, bottom: 400 }) };
 const outside = { target: element, currentTarget: element, clientX: 10, clientY: 10 };
 dialog.props.onPointerDown({ ...outside, clientX: 200, clientY: 200 }); dialog.props.onPointerUp(outside); await f.flush();
 assert.equal(f.button("Select version").props["aria-expanded"], true);
 dialog.props.onPointerDown(outside); dialog.props.onPointerUp(outside); await f.flush();
 assert.equal(f.button("Select version").props["aria-expanded"], false); assert.equal(f.state.acquisitions.length, 0);
});
