import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createLocalD1 } from "../services/local-d1.mjs";

/** Reads the streamed HTML until `marker` appears, without waiting for the end. */
async function readUntil(reader, marker, limitMs = 5000) {
  const decoder = new TextDecoder(); let html = ""; const deadline = Date.now() + limitMs;
  while (!html.includes(marker)) {
    const remaining = deadline - Date.now(); if (remaining <= 0) break;
    const next = await Promise.race([reader.read(), new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), remaining))]);
    if (next.timeout || next.done) break;
    html += decoder.decode(next.value, { stream: true });
  }
  return html;
}
async function readRest(reader) {
  const decoder = new TextDecoder(); let html = "";
  for (;;) { const { done, value } = await reader.read(); if (done) return html; html += decoder.decode(value, { stream: true }); }
}

async function withWorker(gatedPath, body) {
  const root = await mkdtemp(join(tmpdir(), "novi-skeleton-")); const db = createLocalD1(join(root, "test.sqlite3"));
  const originalFetch = globalThis.fetch; const old = { key: process.env.TVDB_API_KEY, auth: process.env.NOVI_AUTH_DISABLED_FOR_TESTS };
  process.env.TVDB_API_KEY = "fixture-skeleton-tvdb-key"; process.env.NOVI_AUTH_DISABLED_FOR_TESTS = "1";
  let open; const gate = new Promise((resolve) => { open = resolve; });
  globalThis.fetch = async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith("/login")) return Response.json({ status: "success", data: { token: "fixture" } });
    if (gatedPath(url)) { await gate; return Response.json({ status: "success", data: { id: 98777, name: "Streamed Fixture", year: "2024", artworks: [] } }); }
    if (url.includes("/filter")) { await gate; return Response.json({ status: "success", data: [{ id: 98778, name: "Streamed Home Fixture", image: "/x.jpg", year: "2025", score: 100 }] }); }
    return new Response("{}", { status: 404 });
  };
  try {
    const { default: worker } = await import(`../dist/server/index.js?skeleton=${Date.now()}`);
    const request = (path, headers) => worker.fetch(new Request(`http://localhost${path}`, { headers }), { DB: db, ASSETS: { fetch: async () => new Response("", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
    await body(request, () => open());
  } finally {
    open();
    globalThis.fetch = originalFetch;
    for (const [name, value] of [["TVDB_API_KEY", old.key], ["NOVI_AUTH_DISABLED_FOR_TESTS", old.auth]]) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    db.close(); await rm(root, { recursive: true, force: true });
  }
}

test("title pages stream the skeleton before TheTVDB answers, then fill in", async () => {
  await withWorker((url) => url.includes("/movies/98777/"), async (request, release) => {
    const response = await request("/title/movie/98777");
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    const early = await readUntil(reader, 'data-page-skeleton="title"');
    assert.match(early, /data-page-skeleton="title"/, "skeleton was not streamed while TheTVDB was pending");
    assert.doesNotMatch(early, /Streamed Fixture/);
    assert.match(early, /aria-label="Mobile navigation"/);
    release();
    assert.match(early + await readRest(reader), /Streamed Fixture/);
  });
});

test("in-app navigation streams the title skeleton before TheTVDB answers", async () => {
  const busting = await import("../node_modules/vinext/dist/server/app-rsc-cache-busting.js");
  await withWorker((url) => url.includes("/movies/98777/"), async (request, release) => {
    const headers = busting.createRscRequestHeaders();
    const url = await busting.createRscRequestUrl("/title/movie/98777", headers);
    const response = await request(url, headers);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") || "", /^text\/x-component/);
    const reader = response.body.getReader();
    const early = await readUntil(reader, "TitleSkeleton");
    assert.match(early, /TitleSkeleton/, "loading boundary was not streamed for client navigation");
    assert.doesNotMatch(early, /Streamed Fixture/);
    release();
    assert.match(early + await readRest(reader), /Streamed Fixture/);
  });
});

test("home streams the catalog skeleton while discovery loads", async () => {
  await withWorker(() => false, async (request, release) => {
    const response = await request("/?tab=movie");
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    const early = await readUntil(reader, 'data-page-skeleton="catalog"');
    assert.match(early, /data-page-skeleton="catalog"/, "skeleton was not streamed while discovery was pending");
    assert.match(early, /Loading movies…/);
    release();
    await readRest(reader);
  });
});

test("skeletons respect reduced motion and client lists use skeleton rows", async () => {
  const css = await readFile(new URL("../app/page-skeleton.module.css", import.meta.url), "utf8");
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{\.bone\{animation:none\}\}/);
  for (const file of ["../app/watchlist/watchlist-view.tsx", "../app/playlists/playlist-library.tsx"]) {
    assert.match(await readFile(new URL(file, import.meta.url), "utf8"), /<ListSkeleton label=/, file);
  }
});
