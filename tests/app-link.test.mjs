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

test("AppLink navigates with the app router, not vinext's broken Link, and keeps full loads on TV", async () => {
  const link = await read("app/app-link.tsx");
  assert.ok(!link.includes('from "next/link"'), "vinext Link reads a renamed export in production builds and never navigates");
  assert.ok(link.includes("const router = useRouter();"));
  assert.ok(link.includes('event.preventDefault();\n    if (document.documentElement.getAttribute("data-novi-tv") === "true") window.location.assign(href);\n    else router.push(href);') || link.includes('event.preventDefault();\r\n    if (document.documentElement.getAttribute("data-novi-tv") === "true") window.location.assign(href);\r\n    else router.push(href);'));
  assert.ok(link.includes('<a ref={ref} href={href} onClick={click} {...rest} data-app-link="">{children}</a>'));
  assert.ok(link.includes("if (preview) rememberTitlePreview(href, preview)"));
  for (const file of ["app/account/page.tsx", "app/credits/page.tsx", "app/login/page.tsx", "app/account/setup/page.tsx"]) assert.ok(!(await read(file)).includes('from "next/link"'), file);
});

test("only plain same-origin left clicks become in-app navigation", async () => {
  const { handlesInApp } = await import("../app/app-link-model.ts");
  const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false };
  const anchor = (target = "", download = false) => ({ target, hasAttribute: (name) => name === "download" && download });
  const at = { origin: "https://novi.stream", href: "https://novi.stream/" };
  assert.equal(handlesInApp(click, anchor(), "/title/movie/5", at), true);
  assert.equal(handlesInApp(click, anchor("_self"), "/watchlist", at), true);
  for (const key of ["metaKey", "ctrlKey", "shiftKey", "altKey", "defaultPrevented"]) assert.equal(handlesInApp({ ...click, [key]: true }, anchor(), "/watchlist", at), false, key);
  assert.equal(handlesInApp({ ...click, button: 1 }, anchor(), "/watchlist", at), false);
  assert.equal(handlesInApp(click, anchor("_blank"), "/watchlist", at), false);
  assert.equal(handlesInApp(click, anchor("", true), "/watchlist", at), false);
  assert.equal(handlesInApp(click, anchor(), "https://thetvdb.com/", at), false);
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
