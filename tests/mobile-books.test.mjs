import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("mobile catalog navigation keeps Books visible", async () => {
  const css = await readFile(new URL("../app/content-browser.module.css", import.meta.url), "utf8");
  assert.match(css, /grid-template-columns:repeat\(4,1fr\)/);
  assert.match(css, /\.nav a:nth-child\(-n\+4\)\{display:block\}/);
});

test("book pages use compact mobile grids and safe bottom spacing", async () => {
  const css = await readFile(new URL("../app/books/books.module.css", import.meta.url), "utf8");
  assert.match(css, /\.grid\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css, /calc\(104px \+ env\(safe-area-inset-bottom\)\)/);
  assert.match(css, /@media\(max-width:560px\)\{\.detailHero\{grid-template-columns:1fr/);
});

test("the audiobook player respects phone safe areas and touch targets", async () => {
  const css = await readFile(new URL("../app/listen/listen.module.css", import.meta.url), "utf8");
  assert.match(css, /min-height:100svh/);
  assert.match(css, /env\(safe-area-inset-top\)/);
  assert.match(css, /\.tools button,\.tools select\{min-height:44px/);
});
