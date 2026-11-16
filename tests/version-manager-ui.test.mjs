import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as workflow from "../app/settings/saved-media-workflow.ts";
import { EDITIONS } from "../modules/acquisition/saved-media-types.ts";
function fixture() {
 const slots = []; let cursor = 0; let pending = []; let tree;
 const state = { calls: [], versions: [], edition: null, closed: 0, confirm: true, confirmations: [], failPreference: false };
 const torrent = { id: 7, hash: "a".repeat(40), name: "Movie pack", size: 500, ready: true, airlocked: false, files: [{ id: 0, name: "Movie.Extended.1080p.mkv", size: 100, edition: "extended" }] };
 const jsx = (type, props) => ({ type, props });
 const react = {
  useState: initial => { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial; return [slots[i], value => { slots[i] = typeof value === "function" ? value(slots[i]) : value; }]; },
  useRef: initial => { const i = cursor++; return slots[i] ??= { current: initial }; },
  useId: () => "version-manager-test",
  useCallback: (fn, deps) => { const i = cursor++; if (!slots[i] || deps.some((value, j) => value !== slots[i].deps[j])) slots[i] = { fn, deps }; return slots[i].fn; },
  useEffect: (fn, deps) => { const i = cursor++; if (!slots[i] || deps.some((value, j) => value !== slots[i].deps[j])) { slots[i]?.cleanup?.(); const record = { deps }; slots[i] = record; pending.push(() => { record.cleanup = fn(); }); } },
 };
 async function request(url, body) {
  state.calls.push({ url, body });
  if (body?.action === "import") return { torrentId: 7, ready: true, detail: "Imported." };
  if (body?.action === "save") { state.versions = [{ id: "saved", label: body.label, edition: body.edition, file_size: 100, file_path: torrent.files[0].name, torrent_id: 7 }]; if (body.makeDefault) state.edition = body.edition; return { count: 1 }; }
  if (body?.action === "default") { if (state.failPreference) throw new Error("Outage"); state.edition = body.edition; return {}; }
  if (url.includes("mode=files")) return { torrent, total: 0, usage: { used: 0, capacity: 1000 } };
  if (url.includes("mode=account")) return { downloads: [torrent], total: 1 };
  return { versions: state.versions, defaultEdition: state.edition, truncated: false };
 }
 const dependencies = { react, "react/jsx-runtime": { jsx, jsxs: jsx }, "@/modules/acquisition/saved-media-types": { EDITIONS },
  "../use-modal-dialog": { useModalDialog() {} }, "./version-manager-title": { TitleIdentity() {} },
  "./version-manager-panels": { FileReview() {}, TorrentDetails() {} }, "./saved-media-workflow": { ...workflow, mediaRequest: request },
  "./saved-media.module.css": { default: new Proxy({}, { get: (_, key) => key }) } };
 const context = { exports: {}, AbortController, Date, window: { addEventListener() {}, removeEventListener() {}, confirm: text => { state.confirmations.push(text); return state.confirm; } }, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } };
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/settings/version-manager.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText, context);
 function render() { cursor = 0; pending = []; tree = context.exports.VersionManager({ title: { tvdbId: 1, mediaType: "movie", name: "Movie", year: "2020" }, open: true, initialPack: null, onClose: () => state.closed++, onMapAnother() {} }); pending.forEach(fn => fn()); return tree; }
 function nodes(node = tree) { if (!node || typeof node !== "object") return []; if (Array.isArray(node)) return node.flatMap(item => nodes(item)); return [node, ...(node.props?.children === undefined ? [] : nodes(node.props.children))]; }
 function text(node) { if (node == null || typeof node === "boolean") return ""; if (Array.isArray(node)) return node.map(text).join(""); if (typeof node === "object") return text(node.props?.children); return String(node); }
 function button(label) { const node = nodes().find(node => node.type === "button" && text(node) === label); assert.ok(node, `Button: ${label}`); return node; }
 function field(label) { const node = nodes().find(node => node.type === "label" && text(node).startsWith(label)); assert.ok(node, label); return nodes(node).find(node => ["select", "input"].includes(node.type)); }
 async function flush() { for (let i = 0; i < 15; i++) await Promise.resolve(); render(); }
 async function click(label) { button(label).props.onClick(); render(); await flush(); }
 async function change(label, value) { field(label).props.onChange({ target: { value } }); render(); await flush(); }
 async function importedDraft() {
  await flush(); await click("Add version"); await change("Edition you want to save", "extended"); await click("Paste magnetUse a known magnet");
  await change("Magnet URI", "magnet:?xt=urn:btih:" + "a".repeat(40));
  const form = nodes().find(node => node.type === "form"); form.props.onSubmit({ preventDefault() {} }); render(); await flush();
 }
 render(); return { state, nodes, text, button, field, click, change, flush, importedDraft, render, panel: () => nodes().find(node => node.type === dependencies["./version-manager-panels"].FileReview) };
}
test("source methods replace one another; Back preserves the imported candidate and does not repeat imports", async () => {
 const f = fixture(); await f.importedDraft();
 assert.equal(f.panel().props.draft.fileId, 0);
 await f.click("Next: review and save"); await f.click("Back"); assert.equal(f.panel().props.draft.fileId, 0);
 await f.click("Back"); assert.ok(f.field("Magnet URI"));
 assert.equal(f.nodes().some(node => node.type === "label" && f.text(node).startsWith("Search your TorBox")), false);
 await f.click("My TorBoxChoose an account download"); assert.ok(f.field("Search your TorBox downloads"));
 assert.equal(f.nodes().some(node => node.type === "label" && f.text(node).startsWith("Magnet URI")), false);
 await f.click("Paste magnetUse a known magnet"); assert.match(f.field("Magnet URI").props.value, /^magnet:/);
 assert.equal(f.state.calls.filter(call => call.body?.action === "import").length, 1);
});
test("mapping saves once when a subsequent preference update fails, and retry preserves the reviewed draft", async () => {
 const f = fixture(); await f.importedDraft(); await f.click("Next: review and save"); await f.change("After saving:", "automatic");
 f.state.failPreference = true; await f.click("Save version");
 assert.equal(f.state.calls.filter(call => call.body?.action === "save").length, 1);
 assert.ok(f.nodes().some(node => node.props?.role === "alert" && /Version saved, but/.test(f.text(node))));
 f.state.failPreference = false; await f.click("Retry Watch preference");
 assert.equal(f.state.calls.filter(call => call.body?.action === "save").length, 1);
 assert.equal(f.state.calls.filter(call => call.body?.action === "airlock").length, 0);
 assert.ok(f.button("Add version"));
});
test("Escape respects discard cancellation and explains that imported torrents remain in TorBox", async () => {
 const f = fixture(); await f.importedDraft(); f.state.confirm = false;
 f.nodes()[0].props.onCancel({ preventDefault() {} }); await f.flush();
 assert.equal(f.state.closed, 0); assert.match(f.state.confirmations[0], /torrent remains in TorBox/);
 assert.equal(f.panel().props.draft.fileId, 0);
});

test("final review can prefer the new edition atomically without an AirLock change", async () => {
 const f = fixture(); await f.importedDraft(); await f.click("Next: review and save"); await f.change("After saving:", "extended");
 await f.click("Save version");
 const saves = f.state.calls.filter(call => call.body?.action === "save");
 assert.equal(saves.length, 1); assert.equal(saves[0].body.makeDefault, true); assert.equal(saves[0].body.mappings[0].fileId, 0);
 assert.equal(f.state.calls.filter(call => call.body?.action === "default" || call.body?.action === "airlock").length, 0);
 assert.equal(f.state.edition, "extended");
 assert.ok(f.nodes().some(node => node.type === "span" && /Preferred edition for Watch/.test(f.text(node))));
});
