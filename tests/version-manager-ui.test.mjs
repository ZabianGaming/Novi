import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as workflow from "../app/settings/saved-media-workflow.ts";
import { EDITIONS } from "../modules/acquisition/saved-media-types.ts";
function fixture(mediaType = "movie", initial = {}) {
 const slots = []; let cursor = 0; let pending = []; let tree;
 const state = { calls: [], versions: [], edition: null, closed: 0, confirm: true, confirmations: [], failPreference: false, failMatching: false, defaultVersionId: null, defaultSourceHash: null, failRefresh: false, ...initial };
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
  if (body?.action === "save") { state.versions = [{ id: "saved", label: body.label, edition: body.edition, file_size: 100, file_path: torrent.files[0].name, torrent_id: 7, hash: torrent.hash }]; if (body.makeDefault) { state.edition = body.edition; state.defaultVersionId = "saved"; state.defaultSourceHash = torrent.hash; } return { count: 1 }; }
  if (body?.action === "airlock") { state.airlockAttempts = (state.airlockAttempts ?? 0) + 1; return { pending: state.airlockAttempts === 1, airlocked: state.airlockAttempts > 1 }; }
  if (body?.action === "default") { if (state.failPreference) throw new Error("Outage"); const selected = state.versions.find(version => version.id === body.versionId); state.edition = selected?.edition ?? body.edition ?? null; state.defaultVersionId = selected?.id ?? null; state.defaultSourceHash = selected?.hash ?? null; return {}; }
  if (url.includes("mode=suggest")) { if (state.failMatching) throw new Error("Matching unavailable"); return { mappings: [{ season: 1, episode: 1, name: "Pilot", fileId: 0 }, { season: 2, episode: 1, name: "Later", fileId: null }], totalEpisodes: 2 }; }
  if (url.includes("mode=files")) return { torrent, total: 0, usage: { used: 0, capacity: 1000 } };
  if (url.includes("mode=account")) return { downloads: [torrent], total: 1 };
  if (url.includes("mode=search")) return state.searchResponse ?? { results: [], failedProviders: 0 };
  if (state.failRefresh) throw new Error("Refresh unavailable");
  return { versions: state.versions, defaultEdition: state.edition, defaultVersionId: state.defaultVersionId, defaultSourceHash: state.defaultSourceHash, truncated: false };
 }
 const dependencies = { react, "react/jsx-runtime": { jsx, jsxs: jsx }, "@/modules/acquisition/saved-media-types": { EDITIONS },
  "../use-modal-dialog": { useModalDialog() {} }, "./version-manager-title": { TitleIdentity() {} },
  "./version-manager-panels": { FileReview() {}, TorrentDetails() {} }, "./saved-media-workflow": { ...workflow, mediaRequest: request },
  "./saved-media.module.css": { default: new Proxy({}, { get: (_, key) => key }) } };
 const context = { exports: {}, AbortController, Date, window: { addEventListener() {}, removeEventListener() {}, confirm: text => { state.confirmations.push(text); return state.confirm; } }, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } };
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/settings/version-manager.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText, context);
 function render() { cursor = 0; pending = []; tree = context.exports.VersionManager({ title: { tvdbId: 1, mediaType, name: "Movie", year: "2020" }, open: true, initialPack: null, onClose: () => state.closed++, onMapAnother() {} }); pending.forEach(fn => fn()); return tree; }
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
 render(); return { state, nodes, text, button, field, click, change, flush, importedDraft, render, storage: () => nodes().find(node => node.type === dependencies["./version-manager-panels"].TorrentDetails), panel: () => nodes().find(node => node.type === dependencies["./version-manager-panels"].FileReview) };
}
test("source methods replace one another; Back preserves the imported candidate and does not repeat imports", async () => {
 const f = fixture(); await f.importedDraft();
 assert.equal(f.panel().props.draft.fileId, 0);
 await f.click("Back to Add version"); await f.click("Review selected torrent"); assert.equal(f.panel().props.draft.fileId, 0);
 await f.click("Back to Add version"); assert.ok(f.field("Magnet URI"));
 assert.equal(f.nodes().some(node => node.type === "label" && f.text(node).startsWith("Search your TorBox")), false);
 await f.click("My TorBoxChoose an account download"); assert.ok(f.field("Search your TorBox downloads"));
 assert.equal(f.nodes().some(node => node.type === "label" && f.text(node).startsWith("Magnet URI")), false);
 await f.click("Paste magnetUse a known magnet"); assert.match(f.field("Magnet URI").props.value, /^magnet:/);
 assert.equal(f.state.calls.filter(call => call.body?.action === "import").length, 1);
});
test("mapping saves once when a subsequent preference update fails, and retry preserves the reviewed draft", async () => {
 const f = fixture("movie", { edition: "extended" }); await f.importedDraft(); await f.change("Default version", "automatic");
 f.state.failPreference = true; await f.click("Save");
 assert.equal(f.state.calls.filter(call => call.body?.action === "save").length, 1);
 assert.ok(f.nodes().some(node => node.props?.role === "alert" && /Version saved, but/.test(f.text(node))));
 f.state.failPreference = false; await f.click("Save");
 assert.equal(f.state.calls.filter(call => call.body?.action === "save").length, 1);
 assert.equal(f.state.calls.filter(call => call.body?.action === "airlock").length, 0);
 assert.ok(f.button("Add version"));
});
test("Escape opens Save/Discard/Keep editing, preserves the draft on cancellation, and warns about imports", async () => {
 const f = fixture(); await f.importedDraft();
 f.nodes()[0].props.onCancel({ preventDefault() {} }); await f.flush();
 assert.equal(f.state.closed, 0);
 assert.ok(f.nodes().some(node => node.props?.role === "alertdialog"));
 assert.ok(f.nodes().some(node => /Imported torrents remain in TorBox/.test(f.text(node))));
 await f.click("Keep editing"); assert.equal(f.panel().props.draft.fileId, 0);
 assert.equal(f.nodes().some(node => node.props?.role === "alertdialog"), false);
});


test("final review can prefer the new edition atomically without an AirLock change", async () => {
 const f = fixture(); await f.importedDraft(); await f.change("Default version", "draft");
 await f.click("Save");
 const saves = f.state.calls.filter(call => call.body?.action === "save");
 assert.equal(saves.length, 1); assert.equal(saves[0].body.makeDefault, true); assert.equal(saves[0].body.mappings[0].fileId, 0);
 assert.equal(f.state.calls.filter(call => call.body?.action === "default" || call.body?.action === "airlock").length, 0);
 assert.equal(f.state.edition, "extended");
 assert.ok(f.nodes().some(node => node.type === "span" && /^Default version$/.test(f.text(node))));
});

test("backdrop pointer clicks close clean managers and prompt for dirty drafts", async () => {
 const f = fixture(); await f.flush();
 const surface = { getBoundingClientRect: () => ({ left: 100, top: 100, right: 900, bottom: 700 }) };
 const outside = { currentTarget: surface, target: surface, clientX: 20, clientY: 20 };
 f.nodes()[0].props.onPointerDown(outside); f.nodes()[0].props.onPointerUp(outside); await f.flush(); assert.equal(f.state.closed, 1);
 const dirty = fixture(); await dirty.importedDraft();
 dirty.nodes()[0].props.onPointerDown(outside); dirty.nodes()[0].props.onPointerUp(outside); await dirty.flush();
 assert.equal(dirty.state.closed, 0); assert.ok(dirty.button("Save and close"));
 await dirty.click("Discard changes"); assert.equal(dirty.state.closed, 1); assert.equal(dirty.state.calls.filter(call => call.body?.action === "save").length, 0);
});
test("Save and close persists the reviewed version and never closes after a failed preference update", async () => {
 const f = fixture("movie", { edition: "extended" }); await f.importedDraft(); await f.change("Default version", "automatic"); f.state.failPreference = true;
 f.nodes()[0].props.onCancel({ preventDefault() {} }); await f.flush(); await f.click("Save and close");
 assert.equal(f.state.closed, 0); assert.ok(f.button("Save"));
 f.state.failPreference = false;
 f.nodes()[0].props.onCancel({ preventDefault() {} }); await f.flush(); await f.click("Save and close");
 assert.equal(f.state.closed, 1); assert.equal(f.state.calls.filter(call => call.body?.action === "save").length, 1);
});
test("inspection opens the dedicated Review and save tab with the four requested destinations", async () => {
 const f = fixture(); await f.importedDraft();
 const nav = f.nodes().find(node => node.type === "nav");
 assert.deepEqual(Array.from(nav.props.children, node => f.text(node)), ["Saved versions", "Add version", "Review and save", "Torrent details"]);
 assert.equal(nav.props.children.find(node => node.props["aria-current"] === "page").props.children, "Review and save");
 assert.ok(f.button("Save")); assert.equal(f.nodes().some(node => node.type === "ol"), false);
});

test("pending AirLock confirmation keeps the original action and does not ask to remove protection", async () => {
 const f = fixture(); await f.importedDraft(); f.storage().props.onProtect(); await f.flush();
 assert.equal(f.storage().props.pending, true); assert.equal(f.state.confirmations.length, 1);
 f.storage().props.onProtect(); await f.flush();
 const actions = f.state.calls.filter(call => call.body?.action === "airlock");
 assert.equal(actions.length, 2); assert.equal(actions[0].body.protect, true); assert.equal(actions[1].body.protect, true);
 assert.equal(f.storage().props.pending, false); assert.equal(f.state.confirmations.length, 1);
});

test("TV inspection loads proposed matches automatically and removes movie-only review controls", async () => {
 const f = fixture("series"); await f.importedDraft();
 assert.equal(f.panel().props.draft.mappings.length, 2);
 assert.equal(f.state.calls.filter(call => call.url.includes("mode=suggest")).length, 1);
 assert.ok(f.nodes().some(node => node.type === "dd" && f.text(node) === "1 episode file selected to save"));
 assert.equal(f.nodes().some(node => node.type === "h3" && f.text(node) === "Review and save"), false);
 assert.equal(f.nodes().some(node => node.type === "label" && f.text(node).startsWith("After saving:")), false);
 assert.equal(f.nodes().some(node => /Using the existing TorBox torrent/.test(typeof node.props?.children === "string" ? node.props.children : "")), false);
 await f.click("Back to Add version"); await f.click("Review selected torrent");
 assert.equal(f.state.calls.filter(call => call.url.includes("mode=suggest")).length, 1);
});

test("TV matching failures retain inspection and expose a retry without importing twice", async () => {
 const f = fixture("series"); f.state.failMatching = true; await f.importedDraft();
 assert.ok(f.panel().props.draft.torrent); assert.equal(f.panel().props.draft.mappings.length, 0);
 f.state.failMatching = false; f.panel().props.onSuggest(); await f.flush();
 assert.equal(f.panel().props.draft.mappings.length, 2);
 assert.equal(f.state.calls.filter(call => call.body?.action === "import").length, 1);
});

test("saved TV versions collapse by numeric season and distinguish episode counts from encodings", async () => {
 const f = fixture("series"); await f.flush();
 f.state.versions = [
  { id: "s8", season: 8, episode: 2, label: "E2 720p" },
  { id: "s1e10", season: 1, episode: 10, label: "E10 720p" },
  { id: "s1e2b", season: 1, episode: 2, label: "E2 4K" },
  { id: "s1e2a", season: 1, episode: 2, label: "E2 1080p" },
  { id: "special", season: 0, episode: 1, label: "Special" },
 ].map(version => ({ ...version, edition: "unknown", file_path: `${version.id}.mkv`, file_size: 100, torrent_id: 7 }));
 await f.click("Refresh versions");
 const groups = f.nodes().filter(node => node.type === "details" && /^(?:Season|Specials)/.test(f.text(node.props.children[0])));
 assert.equal(groups.length, 3); assert.ok(groups.every(node => node.props.open === undefined));
 assert.deepEqual(groups.map(group => f.text(group.props.children[0])), ["Specials 1 episode \u00b7 1 version", "Season 1 2 episodes \u00b7 3 versions", "Season 8 1 episode \u00b7 1 version"]);
 assert.deepEqual(f.nodes(groups[1]).filter(node => node.type === "strong").map(node => f.text(node)), ["E2 1080p", "E2 4K", "E10 720p"]);
 const remove = f.nodes(groups[1]).find(node => node.type === "button" && f.text(node) === "Remove");
 remove.props.onClick(); await f.flush();
 assert.equal(f.state.calls.find(call => call.body?.action === "remove").body.id, "s1e2a");
});

test("Default version lists saved labels above the list beside Add version, and Save applies it from any tab", async () => {
 const f = fixture("movie", { versions: [{ id: "chosen", hash: "b".repeat(40), label: "4K extended", edition: "extended", file_path: "4k.mkv", torrent_id: 8 }] });
 await f.flush(); assert.equal(f.button("Save").props.disabled, true);
 const dropdown = f.field("Default version");
 assert.ok(f.nodes(dropdown).some(node => node.type === "option" && f.text(node) === "4K extended" && node.props.value === "chosen"));
 const bar = f.nodes().find(node => node.props?.className === "defaultVersionBar");
 assert.ok(f.nodes(bar).includes(dropdown)); assert.ok(f.nodes(bar).some(node => node.type === "button" && f.text(node) === "Add version"));
 assert.equal(f.nodes().some(node => /Watch preference|Normal Watch:|Saved files of a preferred/.test(typeof node.props?.children === "string" ? node.props.children : "")), false);
 await f.change("Default version", "chosen"); await f.click("Refresh versions");
 assert.equal(f.field("Default version").props.value, "chosen", "refresh keeps unsaved selection");
 await f.click("Add version"); await f.click("Save");
 const action = f.state.calls.find(call => call.body?.action === "default");
 assert.equal(action.body.versionId, "chosen"); assert.equal(action.body.edition, undefined);
 assert.equal(f.state.calls.filter(call => call.body?.action === "save").length, 0);
 assert.equal(f.button("Save").props.disabled, true);
});

test("TV defaults list a named pack once instead of listing every mapped episode", async () => {
 const hash = "b".repeat(40);
 const f = fixture("series", { versions: [1, 2, 3].map(episode => ({ id: `ep${episode}`, hash, label: "Season 1 1080p", edition: "unknown", season: 1, episode, file_path: `${episode}.mkv`, torrent_id: 8 })) });
 await f.flush();
 const options = f.nodes(f.field("Default version")).filter(node => node.type === "option" && f.text(node) === "Season 1 1080p");
 assert.equal(options.length, 1);
 await f.change("Default version", options[0].props.value); await f.click("Save");
 assert.ok(f.state.calls.find(call => call.body?.action === "default").body.versionId.startsWith("ep"));
});

test("refresh failure after a successful mapping save keeps the draft and retries without saving twice", async () => {
 const f = fixture(); await f.importedDraft(); await f.change("Default version", "draft");
 f.state.failRefresh = true; await f.click("Save");
 assert.ok(f.panel().props.draft.mappingSaved); assert.equal(f.state.closed, 0);
 f.state.failRefresh = false; await f.click("Save");
 assert.equal(f.state.calls.filter(call => call.body?.action === "save").length, 1);
 assert.equal(f.field("Default version").props.value, "saved");
 assert.equal(f.button("Save").props.disabled, true);
});

test("preference-only Save and close preserves failures and closes only after successful saving", async () => {
 const f = fixture("movie", { versions: [{ id: "chosen", hash: "b".repeat(40), label: "My copy", edition: "theatrical", file_path: "movie.mkv", torrent_id: 8 }] });
 await f.flush(); await f.change("Default version", "chosen"); f.state.failPreference = true;
 f.nodes()[0].props.onCancel({ preventDefault() {} }); await f.flush(); await f.click("Save and close");
 assert.equal(f.state.closed, 0); assert.equal(f.field("Default version").props.value, "chosen");
 f.state.failPreference = false; await f.click("Save");
 f.nodes()[0].props.onCancel({ preventDefault() {} }); await f.flush(); assert.equal(f.state.closed, 1);
});

test("search diagnostics show cache age and rate-limit reasons, and Refresh requests respect the server cache path", async () => {
 const f = fixture("movie", { searchResponse: { results: [], failedProviders: 1, oldestResultAt: Date.now() - 600_000, staleResults: true, temporaryCache: false,
   providers: [{ id: "torrentio", name: "Torrentio", status: "failed", reason: "Provider is cooling down after a rate limit.", retryAt: Date.now() + 60_000 }] } });
 await f.flush(); await f.click("Add version"); await f.click("Search releases");
 assert.ok(f.nodes().some(node => node.type === "p" && /Search results from.*TorBox cache checked at/.test(f.text(node))));
 const details = f.nodes().find(node => node.type === "details" && node.props.className === "providerNotice");
 assert.ok(details); assert.equal(details.props.open, undefined);
 assert.match(f.text(details), /Torrentio: Provider is cooling down.*Retry after/);
 await f.click("Refresh results"); assert.match(f.state.calls.at(-1).url, /refresh=1/);
});
