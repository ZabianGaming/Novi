import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { myContentCardDetail } from "../app/my-content/my-content-model.ts";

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
