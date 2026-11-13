import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { startsPageLoad } from "../app/navigation-feedback-model.ts";

const here = "https://novi.stream/?tab=movie";
const tap = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false };
const link = (href, extra = {}) => ({ href, target: "", hasDownload: false, ...extra });

test("plain same-origin taps start a page load", () => {
  assert.equal(startsPageLoad(tap, link("https://novi.stream/title/series/123"), here), true);
  assert.equal(startsPageLoad(tap, link("/watchlist"), here), true);
  assert.equal(startsPageLoad(tap, link("/?tab=series"), here), true);
  assert.equal(startsPageLoad(tap, link("/watchlist", { target: "_self" }), here), true);
});

test("cancelled, modified, new-tab, download, external and API links do not", () => {
  assert.equal(startsPageLoad({ ...tap, defaultPrevented: true }, link("/watchlist"), here), false);
  for (const key of ["metaKey", "ctrlKey", "shiftKey", "altKey"]) assert.equal(startsPageLoad({ ...tap, [key]: true }, link("/watchlist"), here), false, key);
  assert.equal(startsPageLoad({ ...tap, button: 1 }, link("/watchlist"), here), false);
  assert.equal(startsPageLoad(tap, link("/watchlist", { target: "_blank" }), here), false);
  assert.equal(startsPageLoad(tap, link("/watchlist", { hasDownload: true }), here), false);
  assert.equal(startsPageLoad(tap, link("https://thetvdb.com/api-information"), here), false);
  assert.equal(startsPageLoad(tap, link("vlc-x-callback://x-callback-url/download"), here), false);
  assert.equal(startsPageLoad(tap, link("/api/v1/files/1/download"), here), false);
});

test("in-app links count even though Link cancels the click itself", () => {
  const handled = { ...tap, defaultPrevented: true };
  assert.equal(startsPageLoad(handled, link("/title/movie/5", { appLink: true }), here), true);
  assert.equal(startsPageLoad(handled, link("/?tab=movie", { appLink: true }), here), false, "same page");
  assert.equal(startsPageLoad({ ...handled, metaKey: true }, link("/title/movie/5", { appLink: true }), here), false);
  assert.equal(startsPageLoad(handled, link("/title/movie/5"), here), false, "plain links honour cancellation");
});

test("fragment-only links scroll instead of loading", () => {
  assert.equal(startsPageLoad(tap, link("https://novi.stream/?tab=movie#trending"), here), false);
  assert.equal(startsPageLoad(tap, link("#top"), here), false);
  assert.equal(startsPageLoad(tap, link("https://novi.stream/books#book-search"), here), true);
});

test("layout mounts the feedback layer and TV hides it", async () => {
  const layout = await readFile(new URL("../app/layout.tsx", import.meta.url), "utf8");
  assert.match(layout, /<NavigationFeedback \/>\{children\}/);
  const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(css, /html\[data-novi-navigating\] \.noviNavigationProgress\{opacity:1/);
  assert.match(css, /html\[data-novi-tv="true"\] \.noviNavigationProgress\{display:none\}/);
  assert.match(css, /prefers-reduced-motion:reduce\)\{html\[data-novi-navigating\]/);
});
