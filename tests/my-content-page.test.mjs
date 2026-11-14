import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { myContentCardDetail, editorItems, toItemRefs } from "../app/my-content/my-content-model.ts";

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("cards describe size and the day the video was saved", () => {
  assert.equal(myContentCardDetail({ size: 525659410, addedAt: "2026-11-07T01:43:55Z" }), "501 MB · Nov 7, 2026");
  assert.equal(myContentCardDetail({ size: 2.5 * 1024 ** 3, addedAt: null }), "2.5 GB");
  assert.equal(myContentCardDetail({ size: null, addedAt: "2026-01-02T00:00:00Z" }), "Jan 2, 2026");
  assert.equal(myContentCardDetail({ size: null, addedAt: "not a date" }), "");
});

test("My Content is reachable from desktop navigation, the account menu and Playlists", () => {
  const header = source("app/catalog-header.tsx");
  assert.match(header, /<AppLink href="\/my-content" aria-current=\{section === "my-content"/);
  assert.match(header, /"my-content"/);
  assert.match(source("app/playlists/playlist-library.tsx"), /href="\/my-content"/);
});

test("the page requires sign-in and returns to My Content", () => {
  const page = source("app/my-content/page.tsx");
  assert.match(page, /getNoviUser\(\)/);
  assert.match(page, /redirect\("\/login\?returnTo=%2Fmy-content"\)/);
});

const saved = (webId, title) => ({ id: `web:${webId}:0`, webId, fileId: 0, title, fileName: title, size: 1, addedAt: null, href: "" });

test("the collection editor keeps order and marks videos no longer in AirLock", () => {
  const rows = editorItems([{ kind: "web", id: 2, fileId: 0, title: "Cake" }, { kind: "web", id: 9, fileId: 0 }, { kind: "web", id: 1, fileId: 0 }], [saved(1, "One"), saved(2, "Two")]);
  assert.deepEqual(rows, [
    { id: "web:2:0", title: "Two", customTitle: "Cake", missing: false },
    { id: "web:9:0", title: "Missing video", customTitle: "", missing: true },
    { id: "web:1:0", title: "One", customTitle: "", missing: false },
  ]);
});

test("editor rows become collection items, keeping only real custom titles", () => {
  assert.deepEqual(toItemRefs([{ id: "web:2:0", customTitle: " Party " }, { id: "web:1:3", customTitle: "" }, { id: "bogus" }]), [
    { kind: "web", id: 2, fileId: 0, title: "Party" }, { kind: "web", id: 1, fileId: 3 },
  ]);
});

test("collection editing is for administrators on desktop widths", () => {
  const library = source("app/my-content/my-content-library.tsx");
  assert.match(library, /isAdmin\(account\)/);
  assert.match(library, /Collections need the database update\. Ask the owner to run the My Content migration\./);
  assert.match(library, /window\.confirm\(/);
  assert.match(source("app/my-content/my-content.module.css"), /@media \(max-width:700px\)\{.*\.adminControls\{display:none\}/);
  assert.match(source("app/my-content/collection-editor.tsx"), /No longer in AirLock/);
});
