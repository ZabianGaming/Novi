import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

async function freshPreviewModule(storage) {
  globalThis.window = { location: { href: "https://novi.stream/" }, sessionStorage: storage };
  return import(`../app/title-preview.ts?fresh=${Math.random()}`);
}
const memoryStorage = () => { const map = new Map(); return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)) }; };

test("title previews are keyed by title path and survive a full page load", async () => {
  const storage = memoryStorage();
  try {
    const first = await freshPreviewModule(storage);
    assert.equal(first.titlePreviewPath("/title/series/12?season=2&episode=3"), "/title/series/12");
    assert.equal(first.titlePreviewPath("/watchlist"), null);
    let notified = 0; const stop = first.subscribeTitlePreview(() => { notified += 1; });
    const preview = { name: "Fixture", imageUrl: "/poster.jpg", year: "2024", mediaType: "series" };
    first.rememberTitlePreview("/title/series/12?season=2", preview);
    first.rememberTitlePreview("/watchlist", { ...preview, name: "Ignored" });
    stop();
    assert.equal(notified, 1);
    assert.deepEqual(first.readTitlePreview("/title/series/12"), preview);
    assert.equal(first.readTitlePreview("/title/series/13"), null);
    // A new document (fresh module) reads the stored copy.
    const second = await freshPreviewModule(storage);
    assert.deepEqual(second.readTitlePreview("/title/series/12"), preview);
    const broken = await freshPreviewModule({ getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } });
    assert.equal(broken.readTitlePreview("/title/series/12"), null);
  } finally { delete globalThis.window; }
});

test("AppLink navigates in-app without prefetch and keeps full loads on TV", async () => {
  const link = await read("app/app-link.tsx");
  assert.match(link, /<Link ref=\{ref\} href=\{href\} prefetch=\{false\} onClick=\{click\} \{\.\.\.rest\} data-app-link=""/);
  assert.match(link, /getAttribute\("data-novi-tv"\) === "true"[\s\S]*window\.location\.assign\(href\)/);
  assert.match(link, /if \(preview\) rememberTitlePreview\(href, preview\)/);
});

test("cards, featured actions and navigation use in-app links with previews", async () => {
  for (const file of ["app/catalog-card.tsx", "app/home-media-card.tsx", "app/content-browser.tsx", "app/mobile-catalog.tsx", "app/mobile-featured.tsx", "app/desktop-featured.tsx", "app/mobile-search.tsx", "app/watchlist/watchlist-view.tsx", "app/playlists/playlist-library.tsx"]) {
    const source = await read(file);
    assert.match(source, /<AppLink [^>]*preview=/, file);
    assert.doesNotMatch(source, /<a [^>]*href=\{[^}]*(titleHref|\/title\/)/, file);
  }
  const header = await read("app/catalog-header.tsx");
  assert.doesNotMatch(header, /<a /);
  assert.match(header, /<AppLink href="\/watchlist"/);
});

test("pages reset state when only their parameters change", async () => {
  assert.match(await read("app/(catalog)/page.tsx"), /<ContentBrowser key=\{view\}/);
  assert.match(await read("app/title/[mediaType]/[tvdbId]/page.tsx"), /<main key=\{`\$\{mediaType\}:\$\{tvdbId\}`\}/);
  const skeleton = await read("app/page-skeleton.tsx");
  assert.match(skeleton, /useSyncExternalStore\(subscribeTitlePreview, \(\) => readTitlePreview\(pathname\), \(\) => null\)/);
});

test("sign-in redirects drop the in-app navigation cache-busting parameter", async () => {
  const { returnTo } = await import("../modules/security/return-to.ts");
  const at = (path) => ({ nextUrl: new URL(path, "https://novi.stream") });
  assert.equal(returnTo(at("/title/movie/5?_rsc=abc123")), "/title/movie/5");
  assert.equal(returnTo(at("/title/series/7?season=2&_rsc=x&episode=3")), "/title/series/7?season=2&episode=3");
  assert.equal(returnTo(at("/?tab=movie")), "/?tab=movie");
});
