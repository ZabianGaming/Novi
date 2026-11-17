import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { readFileSync } from "node:fs";
import * as workflow from "../app/settings/saved-media-workflow.ts";

function fixture() {
 const state = { draft: { ...workflow.emptyDraft(), torrent: { ready: true, files: Array.from({ length: 21 }, (_, id) => ({ id, name: `Show.file${id}.mkv`, size: 100 })) }, mappings: [
  { season: 8, episode: 1, name: "Future season", fileId: null }, { season: 7, episode: 1, name: "Later season", fileId: null },
  ...Array.from({ length: 21 }, (_, i) => ({ season: 1, episode: i + 1, name: `Episode ${i + 1}`, fileId: i < 20 ? i : null })),
 ] } };
 const slots = []; let cursor = 0, tree;
 const jsx = (type, props) => ({ type, props });
 const dependencies = { "./saved-media-workflow": workflow, "./saved-media.module.css": { default: {} }, "react/jsx-runtime": { jsx, jsxs: jsx }, react: {
  useId: () => "test", useState: initial => { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], value => { slots[i] = typeof value === "function" ? value(slots[i]) : value; }]; },
 } };
 const context = { exports: {}, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } };
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/settings/version-manager-panels.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText, context);
 function render(busy = false) { cursor = 0; tree = context.exports.FileReview({ draft: state.draft, movie: false, busy, onChange: update => { state.draft = update(state.draft); }, onRefresh() {}, onSuggest() {} }); }
 function nodes(node = tree) { if (!node || typeof node !== "object") return []; if (Array.isArray(node)) return node.flatMap(item => nodes(item)); return [node, ...(node.props?.children === undefined ? [] : nodes(node.props.children))]; }
 function text(node = tree) { if (node == null || typeof node === "boolean") return ""; if (Array.isArray(node)) return node.map(item => text(item)).join(""); return typeof node === "object" ? node.props?.children === undefined ? "" : text(node.props.children) : String(node); }
 function label(name) { return nodes().find(node => node.type === "label" && text(node).startsWith(name)); }
 function change(name, value) { const control = nodes(label(name)).find(node => node.type === "input" || node.type === "select"); control.props.onChange({ target: { value: String(value), checked: value === true } }); render(); }
 render(); return { state, nodes, text, label, change, render };
}

test("TV pack review defaults to the matched season and hides unrelated/unmatched episode rows", () => {
 const f = fixture();
 const season = f.nodes(f.label("Season")).find(node => node.type === "select");
 assert.equal(season.props.value, 1);
 assert.deepEqual(Array.from(season.props.children, option => option.props.value), [1, 7, 8]);
 assert.ok(f.label("S1 E1")); assert.equal(f.label("S7 E1"), undefined); assert.equal(f.label("S8 E1"), undefined); assert.equal(f.label("S1 E21"), undefined);
 assert.match(f.text(), /20 of 21 episodes in this season/); assert.match(f.text(), /Filename matches are suggestions/);
 const review = f.nodes().find(node => node.type === "details");
 assert.equal(review.props.open, undefined); assert.match(f.text(review.props.children[0]), /Review or fix episode matches/);
 assert.match(f.text(), /20 of 21 video files have an episode match/); assert.match(f.text(), /1 video file needs an episode assignment/);
 assert.doesNotMatch(f.text(), /reviewed episode mappings|Match aired episodes|0 \/ 0/);
});

test("season filtering and pagination edit the exact episode rather than its old flat-array index", () => {
 const f = fixture(); f.change("Season", 8);
 assert.equal(f.label("S1 E1"), undefined); assert.match(f.text(), /No matching files for this season/);
 f.change("Show unmatched episodes", true); f.change("S8 E1", 20);
 assert.equal(f.state.draft.mappings.find(row => row.season === 8).fileId, 20);
 assert.equal(f.state.draft.mappings.find(row => row.season === 7).fileId, null);
 assert.equal(f.state.draft.mappings.find(row => row.season === 1 && row.episode === 1).fileId, 0);
 f.change("Season", 1);
 f.nodes().find(node => node.type === "button" && f.text(node) === "Next episodes").props.onClick(); f.render();
 assert.ok(f.label("S1 E21")); f.change("S1 E21", 19);
 assert.equal(f.state.draft.mappings.find(row => row.season === 1 && row.episode === 21).fileId, 19);
 assert.equal(f.state.draft.mappings.find(row => row.season === 8).fileId, 20);
});

test("loading and failed matching offer meaningful status and retry rather than an empty zero-total selector", () => {
 const f = fixture(); f.state.draft.mappings = []; f.render(true);
 assert.match(f.text(), /Matching episode files/); assert.doesNotMatch(f.text(), /0 \/ 0/);
 f.render(false); assert.match(f.text(), /Load episode matches/);
 f.state.draft.episodeMatchesLoaded = true; f.render(false);
 assert.match(f.text(), /No aired catalog episodes/); assert.doesNotMatch(f.text(), /Load episode matches/);
});
