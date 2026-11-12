import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { displayAttributesSnapshot } from "../app/ipad-display.ts";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
// Strip @media(hover:hover) and (pointer:fine){...} blocks, leaving rules every device applies.
const outsideFinePointer = (css) => css.replace(/@media\(min-width:721px\) and \(hover:hover\) and \(pointer:fine\)\{[^{}]*(?:\{[^}]*\}[^{}]*)*\}|@media\(hover:hover\) and \(pointer:fine\)\{[^{}]*(?:\{[^}]*\}[^{}]*)*\}/g, "");

test("display attribute snapshot is ES5 and records only display attributes", () => {
  const source = ts.createSourceFile("snapshot.js", displayAttributesSnapshot, ts.ScriptTarget.ES5, true, ts.ScriptKind.JS);
  assert.deepEqual(source.parseDiagnostics, []);
  assert.equal(ts.transpile(displayAttributesSnapshot, { target: ts.ScriptTarget.ES5 }).replace(/\s/g, ""), displayAttributesSnapshot.replace(/\s/g, ""));
  const window = {};
  const attributes = [["lang", "en"], ["data-novi-ipad", "true"], ["data-novi-tv", "false"], ["style", "background-color: #080b14;"]].map(([name, value]) => ({ name, value }));
  runInNewContext(displayAttributesSnapshot, { window, document: { documentElement: { attributes } } });
  assert.deepEqual({ ...window.__noviDisplayAttributes }, { "data-novi-ipad": "true", "data-novi-tv": "false", style: "background-color: #080b14;" });
});

test("layout snapshots display attributes after the bootstraps and restores them in the app", async () => {
  const layout = await read("app/layout.tsx");
  assert.match(layout, /__html: tvDisplayBootstrap \+ iPadDisplayBootstrap \+ displayAttributesSnapshot/);
  assert.ok(layout.indexOf("<DisplayAttributes />") > layout.indexOf("<body"));
  const restore = await read("app/display-attributes.tsx");
  assert.match(restore, /useLayoutEffect/);
  assert.match(restore, /if \(!root\.hasAttribute\(name\)\) root\.setAttribute\(name, value\)/);
});

test("home renders the local week label only on the client", async () => {
  const browser = await read("app/content-browser.tsx");
  assert.match(browser, /useSyncExternalStore\(noSubscription, weekLabel, \(\) => null\)/);
  assert.doesNotMatch(browser, /Week of \{weekLabel\(\)\}/);
});

test("card hover outlines and hover-revealed actions apply only to fine pointers", async () => {
  const rows = outsideFinePointer(await read("app/home-rows.module.css"));
  assert.doesNotMatch(rows, /\.card>a:hover/);
  assert.doesNotMatch(rows, /\.card:hover>\[data-tv-card-actions\]/);
  assert.doesNotMatch(rows, /\[data-tv-card-actions\]\{[^}]*opacity:0/);
  const browser = outsideFinePointer(await read("app/content-browser.module.css"));
  assert.doesNotMatch(browser, /\.card:hover|\.continueCard:hover/);
});

test("recent searches appear above popular titles", async () => {
  const mobile = await read("app/mobile-search.tsx");
  assert.ok(mobile.indexOf('id="search-recent"') < mobile.indexOf('id="search-popular"'));
  const search = await read("app/catalog-search.tsx");
  assert.ok(search.indexOf("<h2>Recently searched</h2>") < search.indexOf("<h2>Popular titles</h2>"));
});

test("phone title details centre the title, facts and actions", async () => {
  const css = await read("app/title/mobile-details.module.css");
  const phone = css.slice(css.lastIndexOf("@media(max-width:720px){"));
  for (const rule of [".page .hero h1{font-size:2rem;text-align:center}", ".page .hero .metadata{justify-content:center}", '[data-novi-action="play"]){flex:0 1 auto;width:min(100%,280px);justify-content:center}', ".page .hero :global([data-novi-title-toolbar])>div:last-child{justify-content:center}"]) assert.ok(phone.includes(rule), rule);
});
