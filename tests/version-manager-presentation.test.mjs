import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import * as workflow from "../app/settings/saved-media-workflow.ts";
function load(name, help = false) {
 const context = { exports: {}, require: name => {
  if (name === "react") return help ? { ...React, useState: () => [true, () => {}] } : React;
  if (name === "react/jsx-runtime") return jsx;
  if (name === "./saved-media-workflow") return workflow;
  if (name === "./saved-media.module.css") return { default: new Proxy({}, { get: (_, key) => key }) };
  assert.fail(name);
 } };
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL(`../app/settings/${name}`, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, context);
 return context.exports;
}
test("title metadata renders a real separator rather than a placeholder question mark", () => {
 const { TitleIdentity } = load("version-manager-title.tsx");
 const html = renderToStaticMarkup(React.createElement(TitleIdentity, { title: { name: "A movie", year: "1978", mediaType: "movie", imageUrl: null } }));
 assert.match(html, /1978.*\u00b7.*Movie/); assert.doesNotMatch(html, /1978.*\?/);
 assert.equal(workflow.suggestedLabel("directors-cut", "Film.1080p.mkv"), "Director's cut \u00b7 1080p");
});
test("AirLock is a compact action with expandable help and no quota/hash/technical dump", () => {
 const { TorrentDetails } = load("version-manager-panels.tsx");
 const props = { details: { torrent: { ready: true, airlocked: false, hash: "private-hash", size: 1000 } }, busy: false, onProtect() {} };
 const html = renderToStaticMarkup(React.createElement(TorrentDetails, props));
 assert.match(html, /Add to AirLock/); assert.match(html, /About AirLock/); assert.match(html, /aria-expanded="false"/);
 assert.doesNotMatch(html, /Technical details|private-hash|Account storage|Total size|Saved mappings/);
 const help = load("version-manager-panels.tsx", true).TorrentDetails;
 assert.match(renderToStaticMarkup(React.createElement(help, props)), /AirLock protects the entire torrent/);
 assert.match(renderToStaticMarkup(React.createElement(TorrentDetails, { ...props, pending: true })), /Check AirLock status/);
});
