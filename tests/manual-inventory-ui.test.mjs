import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { readFileSync } from "node:fs";
import * as workflow from "../app/settings/saved-media-workflow.ts";
import { EDITIONS } from "../modules/acquisition/saved-media-types.ts";

const hash = "a".repeat(40), id = "11111111-1111-1111-1111-111111111111";
const source = { hash, title: "Show season pack", magnet: `magnet:?xt=urn:btih:${hash}`, size: 1000 };
const version = { id, hash, media_type: "series", tvdb_id: 7, season: 1, episode: 3, label: "720p", edition: "unknown", file_path: "Show.S01E03.mkv", file_size: 100 };
function fixture(card = false, initiallyActive = true) {
 const slots = []; let cursor = 0, pending = [], tree, active = initiallyActive;
 const state = { calls: [], versions: [version], confirm: true, changed: 0, fail: false, copied: [], managed: [] };
 const jsx = (type, props) => ({ type, props });
 const react = {
  useState: initial => { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial; return [slots[i], value => { slots[i] = typeof value === "function" ? value(slots[i]) : value; }]; },
  useRef: initial => { const i = cursor++; return slots[i] ??= { current: initial }; },
  useEffect: (fn, deps) => { const i = cursor++; if (!slots[i] || deps.some((value, j) => value !== slots[i].deps[j])) { slots[i]?.cleanup?.(); const record = { deps }; slots[i] = record; pending.push(() => { record.cleanup = fn(); }); } },
 };
 async function request(url, body) {
  state.calls.push({ url, body }); if (state.fail) throw new Error("Temporarily unavailable");
  if (body?.action === "edit") state.versions = state.versions.map(row => row.id === body.id ? { ...row, label: body.label, edition: body.edition } : row);
  if (body?.action === "remove") state.versions = state.versions.filter(row => row.id !== body.id);
  if (body?.action === "remove-source") state.versions = [];
  if (body) return {};
  const params = new URL(url, "https://novi.test").searchParams;
  if (params.get("mode") === "all") return { sources: [source], total: 26 };
  if (url.includes("metadata/tvdb/title")) return { data: { mediaType: "series", tvdbId: 7, name: "Show" } };
  const page = Number(params.get("page") ?? 0);
  return { versions: state.versions.slice(page * 50, page * 50 + 50), total: state.versions.length };
 }
 const dependencies = { react, "react/jsx-runtime": { jsx, jsxs: jsx }, "./saved-media-workflow": { ...workflow, mediaRequest: request }, "@/modules/acquisition/saved-media-types": { EDITIONS }, "./version-manager": { VersionManager() {} }, "./saved-media.module.css": { default: {} } };
 const context = { exports: {}, AbortController, window: { confirm: () => state.confirm }, navigator: { clipboard: { writeText: async value => state.copied.push(value) } }, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } };
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/settings/all-saved-media.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText, context);
 function render() { cursor = 0; pending = []; tree = card ? context.exports.SavedSource({ source, onChanged: () => state.changed++, onManage: async (row, refresh) => state.managed.push({ row, refresh }) }) : context.exports.AllSavedMediaSettings({ active }); pending.forEach(fn => fn()); }
 function nodes(node = tree) { if (!node || typeof node !== "object") return []; if (Array.isArray(node)) return node.flatMap(item => nodes(item)); return [node, ...(node.props?.children === undefined ? [] : nodes(node.props.children))]; }
 function text(node) { if (node == null || typeof node === "boolean") return ""; if (Array.isArray(node)) return node.map(text).join(""); return typeof node === "object" ? text(node.props?.children) : String(node); }
 function button(label) { const found = nodes().find(node => node.type === "button" && text(node) === label); assert.ok(found, label); return found; }
 async function flush() { for (let i = 0; i < 25; i++) await Promise.resolve(); render(); }
 async function click(label) { button(label).props.onClick(); render(); await flush(); }
 async function expand() { tree.props.onToggle({ currentTarget: { open: true } }); await flush(); }
 function change(label, value) { const node = nodes().find(node => node.type === "label" && text(node).startsWith(label)); nodes(node).find(node => node.type === "input" || node.type === "select").props.onChange({ target: { value } }); render(); }
 async function submit() { nodes().find(node => node.type === "form").props.onSubmit({ preventDefault() {} }); await flush(); }
 render(); return { state, nodes, text, button, flush, click, expand, change, submit, activate: value => { active = value; render(); } };
}

test("inventory loads only on its tab, searches release names and pages torrent groups", async () => {
 const f = fixture(false, false); await f.flush(); assert.equal(f.state.calls.length, 0);
 f.activate(true); await f.flush(); assert.match(f.state.calls[0].url, /mode=all/);
 await f.click("Next torrents"); assert.match(f.state.calls.at(-1).url, /page=1/);
 f.change("Search torrent name", "Show"); await f.submit();
 assert.match(f.state.calls.at(-1).url, /q=Show&page=0/);
});

test("saved torrent edits persist metadata, retain failed drafts and open full title management", async () => {
 const f = fixture(true); assert.equal(f.state.calls.length, 0); await f.expand();
 await f.click("Edit"); f.change("Version label", "My preferred encoding");
 f.state.fail = true; await f.submit(); assert.ok(f.button("Save changes"));
 f.state.fail = false; await f.submit();
 const edit = f.state.calls.findLast(call => call.body?.action === "edit").body;
 assert.equal(edit.id, id); assert.equal(edit.mediaType, "series"); assert.equal(edit.tvdbId, 7); assert.equal(edit.label, "My preferred encoding");
 assert.equal(f.state.changed, 1); await f.click("Manage title"); assert.equal(f.state.managed[0].row.id, id);
 await f.click("Copy magnet"); assert.deepEqual(f.state.copied, [source.magnet]);
});

test("cancelled removals do nothing; mapping and whole-source removals use separate explicit actions", async () => {
 const f = fixture(true); await f.expand(); f.state.confirm = false;
 await f.click("Remove"); await f.click("Remove all saved versions"); assert.equal(f.state.calls.filter(call => call.body).length, 0);
 f.state.confirm = true; await f.click("Remove");
 assert.equal(f.state.calls.find(call => call.body)?.body.id, id); assert.equal(f.state.changed, 1);
 const pack = fixture(true); await pack.expand(); await pack.click("Remove all saved versions");
 assert.deepEqual({ ...pack.state.calls.find(call => call.body).body }, { action: "remove-source", hash });
});

test("source file pagination reaches mappings beyond a single season or page", async () => {
 const f = fixture(true); f.state.versions = Array.from({ length: 51 }, (_, i) => ({ ...version, id: String(i), episode: i + 1 }));
 await f.expand(); await f.click("Next files");
 assert.match(f.state.calls.at(-1).url, /page=1/); assert.equal(f.nodes().filter(node => node.type === "li").length, 1);
 await f.click("Previous files"); assert.equal(f.nodes().filter(node => node.type === "li").length, 50);
});
