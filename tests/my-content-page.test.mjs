import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { formatRuntime, myContentCardDetail, editorItems, toItemRefs, fitWithin, ARTWORK_LIMITS } from "../app/my-content/my-content-model.ts";

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("cards describe the runtime and the day the video was saved", () => {
  assert.equal(myContentCardDetail({ durationSeconds: 4832, addedAt: "2026-11-07T01:43:55Z" }), "1:20:32 · Nov 7, 2026");
  assert.equal(myContentCardDetail({ durationSeconds: 185, addedAt: null }), "3:05");
  assert.equal(myContentCardDetail({ durationSeconds: null, addedAt: "2026-01-02T00:00:00Z" }), "Jan 2, 2026");
  assert.equal(myContentCardDetail({ durationSeconds: null, addedAt: "not a date" }), "");
  assert.equal(formatRuntime(3600), "1:00:00");
  assert.equal(formatRuntime(59), "0:59");
  assert.equal(formatRuntime(0), "");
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
  assert.match(source("app/my-content/collection-page.tsx"), /window\.confirm\(/);
  assert.match(source("app/my-content/my-content.module.css"), /@media \(max-width:700px\)\{.*\.adminControls\{display:none\}/);
  assert.match(source("app/my-content/collection-editor.tsx"), /No longer in AirLock/);
});

test("artwork is scaled to fit its slot and never enlarged", () => {
  assert.deepEqual(fitWithin(4000, 3000, 1920, 1080), { width: 1440, height: 1080 });
  assert.deepEqual(fitWithin(600, 900, 800, 1200), { width: 600, height: 900 });
  assert.deepEqual(fitWithin(3000, 6000, 800, 1200), { width: 600, height: 1200 });
  assert.deepEqual(fitWithin(1999, 1001, 1920, 1080), { width: 1920, height: 961 });
  assert.deepEqual(ARTWORK_LIMITS, { poster: [800, 1200], wallpaper: [1920, 1080] });
});

test("My Content shows collections first, with pages for each collection and for all content", () => {
  assert.match(source("app/my-content/all/page.tsx"), /redirect\("\/login\?returnTo=%2Fmy-content%2Fall"\)/);
  assert.match(source("app/my-content/collections/[id]/page.tsx"), /returnTo=\$\{encodeURIComponent\(`\/my-content\/collections\/\$\{id\}`\)\}/);
  assert.match(source("app/my-content/collection-page.tsx"), /This collection isn&apos;t available\./);
  const library = source("app/my-content/my-content-library.tsx");
  assert.match(library, /href="\/my-content\/all"/);
  assert.match(library, /View all content/);
  assert.match(source("app/my-content/my-content-cards.tsx"), /\/my-content\/collections\/\$\{/);
  assert.match(source("app/my-content/collection-editor.tsx"), /Artwork needs the database update\./);
  const upload = source("app/my-content/artwork-upload.ts");
  assert.match(upload, /webp = 0\.82/);
  assert.match(upload, /"image\/webp"/);
  assert.match(upload, /jpeg = 0\.85/);
});

test("artwork that finishes uploading after the editor closes still refreshes the page", () => {
  const editor = source("app/my-content/collection-editor.tsx");
  assert.match(editor, /if \(!openRef\.current\) onSaved\(\);/);
});

test("a My Content video the device can't decode falls back to TorBox conversion", () => {
  const player = source("app/watch/player.tsx");
  const recovery = player.slice(player.indexOf("recoverDirectCopy.current = () => {"), player.indexOf("const useNoviDelivery"));
  assert.match(recovery, /if \(routeThroughNovi\.current \|\| !torboxDirectStreamingEnabled \|\| assetId \|\| !canonicalItemId\) return false;/);
  assert.match(recovery, /if \(!context\) return false;/, "finding another copy still needs a catalog title");
  assert.ok(recovery.indexOf("providerConversionTried.current.add") < recovery.indexOf("if (!context) return false;"), "conversion is tried before the context check");
});
