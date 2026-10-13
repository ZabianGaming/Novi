import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("mobile catalog navigation exposes primary destinations and a More sheet", async () => {
  const css = await readFile(new URL("../app/content-browser.module.css", import.meta.url), "utf8");
  const header = await readFile(new URL("../app/catalog-header.tsx", import.meta.url), "utf8");
  const shell = await readFile(new URL("../app/mobile-shell.module.css", import.meta.url), "utf8");
  assert.match(shell, /grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(css, /\.mobileNav\{position:fixed/);
  assert.match(css, /\.mobileMenuBackdrop\{/);
  assert.match(header, /<MobileBottomNav section=\{section\}/);
  for (const destination of ["My Watchlist", "Playlists", "My Profile"]) assert.match(header, new RegExp(destination));
  assert.match(header, /aria-label="More navigation"/);
  assert.match(header, /menu\.current/);
  assert.match(header, /Browse All/);
  assert.match(header, /href="\/settings"/);
  assert.match(header, /href="\/books"/);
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

test("audiobook playback speed is capped at 2x in the player and API", async () => {
  const player = await readFile(new URL("../app/listen/audiobook-player.tsx", import.meta.url), "utf8");
  const store = await readFile(new URL("../modules/audiobooks/store.ts", import.meta.url), "utf8");
  assert.match(player, /PLAYBACK_RATES = \[\.5, \.75, 1, 1\.25, 1\.5, 1\.75, 2\]/);
  assert.doesNotMatch(player, /2\.5,3/);
  assert.match(store, /playbackRate > 2/);
});

test("audiobook progress restoration waits for the server and autosave remains stable", async () => {
  const player = await readFile(new URL("../app/listen/audiobook-player.tsx", import.meta.url), "utf8");
  assert.match(player, /restoreReady/);
  assert.match(player, /visibilitychange/);
  assert.match(player, /playbackSnapshot/);
  assert.match(player, /onLoadedMetadata=\{mediaReady\}/);
  assert.doesNotMatch(player, /\[chapter,playing,rate\]/);
});

test("mobile video playback retains Novi controls instead of hiding the chrome", async () => {
  const player = await readFile(new URL("../app/watch/player.tsx", import.meta.url), "utf8");
  const css = await readFile(new URL("../app/watch/watch.module.css", import.meta.url), "utf8");
  assert.match(player, /const nativeControls = false/);
  assert.match(css, /\.chrome\{display:flex/);
  assert.doesNotMatch(css, /\.chrome\{display:none\}/);
});

test("library settings expose an admin-managed staging path", async () => {
  const settings = await readFile(new URL("../app/settings/library-settings.tsx", import.meta.url), "utf8");
  assert.match(settings, /htmlFor="staging-path"/);
  assert.match(settings, /same volume as the library/);
});
