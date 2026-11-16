import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { movieEditionChoices } from "../modules/acquisition/movie-editions.ts";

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
  "@/modules/acquisition/movie-editions": { movieEditionChoices },
  "./settings/saved-media.module.css": { default: {} },
 };
 const context = { exports: {}, AbortController, URLSearchParams, fetch: async (url, init) => {
  state.calls.push({ url, init }); const payload = state.fail ? { detail: "Unavailable" } : { versions: state.versions, defaultEdition: null };
  return { ok: !state.fail, json: async () => payload };
 }, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } };
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/saved-version-picker.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText, context);
 function render() { cursor = 0; effects = []; tree = context.exports.SavedVersionPicker({ title, target, onMessage() {} }); effects.forEach(fn => fn()); }
 function nodes(node = tree) { if (!node || typeof node !== "object") return []; if (Array.isArray(node)) return node.flatMap(item => nodes(item)); return [node, ...(node.props?.children === undefined ? [] : nodes(node.props.children))]; }
 function text(node) { if (node == null || typeof node === "boolean") return ""; if (Array.isArray(node)) return node.map(text).join(""); return typeof node === "object" ? text(node.props?.children) : String(node); }
 function button(label) { return nodes().find(node => node.type === "button" && text(node) === label); }
 async function flush() { for (let i = 0; i < 10; i++) await Promise.resolve(); render(); }
 async function click(label) { assert.ok(button(label), label); await button(label).props.onClick(); render(); await flush(); }
 render(); return { state, button, flush, click, episode: number => { target = { kind: "episode", seasonNumber: 1, episodeNumber: number }; render(); } };
}
const extended = { id: "saved", edition: "extended", file_path: "Film.Extended.mp4", label: "Extended 1080p" };

test("Play version stays hidden without manual files, including formerly seeded LOTR titles", async () => {
 const f = fixture(); assert.equal(f.button("Play version"), undefined); await f.flush();
 assert.equal(f.button("Play version"), undefined); assert.equal(f.state.calls.length, 1);
 assert.match(f.state.calls[0].url, /saved-versions/); assert.equal(f.state.acquisitions.length, 0);
 const failed = fixture([], "movie", true); await failed.flush(); assert.equal(failed.button("Play version"), undefined);
});

test("manual editions enable the chooser and edition playback remains separate from preference writes", async () => {
 const f = fixture([extended]); await f.flush(); assert.ok(f.button("Play version"));
 await f.click("Play version"); assert.ok(f.button("Play Extended")); assert.equal(f.button("Play Director's cut"), undefined);
 await f.click("Play Extended");
 assert.equal(f.state.acquisitions[0].edition, "extended"); assert.equal(f.state.acquisitions[0].resume, false);
 assert.ok(f.state.calls.every(call => !call.init.method || call.init.method === "GET"));
});

test("saved standard and unspecified files remain explicitly selectable", async () => {
 for (const edition of ["theatrical", "unknown"]) { const f = fixture([{ ...extended, edition }]); await f.flush(); assert.ok(f.button("Play version")); }
});

test("episode changes hide the previous episode's choice and recheck exact coverage", async () => {
 const f = fixture([extended], "series"); await f.flush(); assert.ok(f.button("Play version"));
 f.state.versions = []; f.episode(2); assert.equal(f.button("Play version"), undefined); await f.flush();
 assert.equal(f.button("Play version"), undefined); assert.match(f.state.calls.at(-1).url, /season=1&episode=2/);
});

test("opening refreshes removed mappings without losing the dialog's close action", async () => {
 const f = fixture([extended]); await f.flush(); f.state.versions = []; await f.click("Play version");
 assert.equal(f.button("Play version"), undefined); assert.ok(f.button("Close")); assert.equal(f.button("Play Extended"), undefined);
 assert.equal(f.button("Play Standard / theatrical"), undefined);
});
