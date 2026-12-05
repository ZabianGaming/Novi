import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parse as parseYaml } from "yaml";
import { parse as parseHtml } from "node-html-parser";
import { supabaseFixture } from "./fixtures/supabase.mjs";

async function request(path = "/", accept = "text/html", bindings = {}) {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-${path}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request(`http://localhost${path}`, { headers: { accept } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) }, ...bindings },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("renders an honest TheTVDB setup state without sample catalog content", async () => {
  const response = await request();
  assert.equal(response.status, 200);
  const html = await response.text();

  assert.match(html, /<title>Novi — Your media, beautifully unified<\/title>/i);
  assert.match(html, /Connect TheTVDB to begin browsing\./);
  assert.match(html, /Get a TheTVDB API key/);
  assert.match(html, /Metadata provided by TheTVDB/);
  assert.match(html, /Novi only displays real metadata/);
  assert.doesNotMatch(html, /The Last Horizon|Signal Lost|Recently added|Continue watching/);
  assert.doesNotMatch(html, /codex-preview|react-loading-skeleton/i);
});

test("publishes enabled modules through the capability contract", async () => {
  const response = await request("/api/v1/capabilities", "application/json");
  assert.equal(response.status, 200);
  const body = await response.json();

  assert.equal(body.apiVersion, "v1");
  assert.deepEqual(body.modules.map((module) => module.moduleId), ["core", "accounts", "system-settings", "web-shell", "metadata-tvdb", "playback", "search-indexers", "search-profiles", "acquisition-torbox", "subtitles", "audiobooks"]);
  assert.ok(body.modules.every((module) => module.state !== "disabled"));
  assert.ok(body.modules[0].featureFlags.includes("core.capabilities"));
  assert.equal(body.modules[1].state, "enabled");
  assert.equal(body.modules[2].state, "degraded");
  assert.equal(body.modules[4].state, "degraded");
  assert.equal(body.modules[5].state, "enabled");
  assert.equal(body.modules[6].state, "enabled");
  assert.equal(body.modules[7].state, "degraded");
  assert.equal(body.modules[8].state, "degraded");
  assert.equal(body.modules[9].state, "degraded");
  assert.equal(body.modules[10].state, "enabled");
});

test("keeps the architecture module catalog aligned with runtime capabilities", async () => {
  const response = await request("/api/v1/capabilities", "application/json");
  const runtime = await response.json();
  const architecture = parseYaml(await readFile(new URL("../architecture/modules.yaml", import.meta.url), "utf8"));
  assert.deepEqual(architecture.modules.map(({ moduleId, version }) => ({ moduleId, version: String(version) })), runtime.modules.map(({ moduleId, version }) => ({ moduleId, version })));
});

test("renders the independent Books experience with real metadata links", async () => {
  const supabase = await supabaseFixture(); const restoreSupabase = await supabase.useAsTestAccount();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input?.url ?? input);
    if (url.startsWith(supabase.url)) return originalFetch(input, init);
    if (url.includes("openlibrary.org/trending/weekly.json")) return Response.json({ works: [{ key: "/works/OL123W", title: "Fixture Book", author_name: ["Fixture Author"], author_key: ["OL456A"], first_publish_year: 2024, cover_i: 789, subject: ["Adventure"], edition_count: 4 }] });
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    const response = await request("/books");
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /Novi Books/);
    assert.match(html, /Trending Books/);
    assert.match(html, /Fixture Book/);
    assert.match(html, /href="\/books\/OL123W"/);
    assert.match(html, /Books from Authors You Follow/);
  } finally { globalThis.fetch = originalFetch; restoreSupabase(); await supabase.close(); }
});

test("renders a book detail route without passing event handlers across the server boundary", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("openlibrary.org/works/OL987654W.json")) return Response.json({ key: "/works/OL987654W", title: "Detail Fixture", description: "A complete book detail fixture.", covers: [456] });
    if (url.includes("openlibrary.org/search.json")) return Response.json({ docs: [{ key: "/works/OL987654W", title: "Detail Fixture", author_name: ["Detail Author"], author_key: ["OL654321A"], first_publish_year: 2025, cover_i: 456, subject: ["Fiction"], edition_count: 2 }] });
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    const response = await request("/books/OL987654W");
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /Detail Fixture/);
    assert.match(html, /Detail Author/);
    assert.match(html, /Audiobook playback isn&#x27;t available in Novi yet\./);
    assert.match(html, /href="\/books#book-search"/);
  } finally { globalThis.fetch = originalFetch; }
});

test("exposes a secret-free Supabase auth setup state", async () => {
  const configuration = await request("/api/v1/auth/config", "application/json");
  assert.equal(configuration.status, 200);
  const body = await configuration.json();
  assert.deepEqual(body, { provider: "supabase", configured: false, url: null, publishableKey: null });
  const session = await request("/api/v1/auth/session", "application/json");
  const sessionBody = await session.json();
  assert.equal(sessionBody.user.role, "owner");
  assert.doesNotMatch(JSON.stringify({ body, sessionBody }), /secret|service.role|refresh.token/i);
});

test("does not send invitations while Supabase is unconfigured", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-supabase-unconfigured`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(new Request("http://localhost/api/v1/auth/invitations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "person@example.com" }) }), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(response.status, 503);
});

test("renders server enrollment without exposing its access code", async () => {
  const page = await request("/join");
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Create your account/);
  assert.match(html, /Server access code/);
  const response = await request("/api/v1/auth/enroll", "application/json");
  assert.equal(response.status, 405);
  assert.doesNotMatch(html, /NOVI_SERVER_ACCESS_CODE|RESEND_API_KEY/);
});

test("keeps playback progress behind durable account-scoped storage", async () => {
  const response = await request("/api/v1/playback/progress", "application/json");
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.detail, "Personal data storage is not configured.");
  assert.doesNotMatch(JSON.stringify(body), /localStorage|cookie|token/i);
});

test("reports TVDB configuration without leaking secret fields", async () => {
  const response = await request("/api/v1/metadata/tvdb/health", "application/json");
  assert.equal(response.status, 200);
  const body = await response.json();

  assert.deepEqual(body, { provider: "thetvdb", apiVersion: "v4", state: "unconfigured" });
  assert.doesNotMatch(JSON.stringify(body), /key|pin|token/i);
});

test("rejects search cleanly while TVDB is unconfigured", async () => {
  const response = await request("/api/v1/metadata/tvdb/search?query=dark", "application/json");
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.status, 503);
  assert.equal(body.detail, "TheTVDB is not configured.");
});

test("rejects catalog discovery cleanly while TVDB is unconfigured", async () => {
  const response = await request("/api/v1/metadata/tvdb/discover", "application/json");
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.detail, "TheTVDB is not configured.");
  assert.doesNotMatch(JSON.stringify(body), /apiKey|subscriberPin|token/i);
});

test("card artwork returns branded backgrounds and clear logos without changing hero wallpapers", async () => {
  const previousKey = process.env.TVDB_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.TVDB_API_KEY = "fixture-card-artwork-secret";
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.endsWith("/login")) return Response.json({ data: { token: "fixture-card-token" } });
    if (url.endsWith("/artwork/types")) return Response.json({ data: [{ id: 3, name: "Background", recordType: "series" }, { id: 15, name: "Background", recordType: "movie" }, { id: 24, name: "Movie ClearLogo", recordType: "movie" }] });
    if (url.endsWith("/series/301/extended")) return Response.json({ data: { artworks: [
      { type: 3, image: "/plain.jpg", width: 1920, height: 1080, includesText: false },
      { type: 3, image: "/branded.jpg", thumbnail: "/branded-small.jpg", width: 1920, height: 1080, includesText: true, language: "eng" },
    ] } });
    if (url.endsWith("/movies/302/extended")) return Response.json({ data: { artworks: [
      { type: 15, image: "/movie.jpg", width: 1920, height: 1080, includesText: false },
      { type: 24, image: "/logo.png", width: 800, height: 310, language: "eng" },
    ] } });
    throw new Error("Provider failure containing a private fixture token");
  };
  try {
    const response = await request("/api/v1/metadata/card-artwork?mediaType=series&tvdbId=301");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /private/);
    assert.deepEqual((await response.json()).artwork, { imageUrl: "https://artworks.thetvdb.com/branded.jpg", thumbnailUrl: "https://artworks.thetvdb.com/branded-small.jpg", includesTitle: true, logoUrl: null, fallbackImageUrl: "https://artworks.thetvdb.com/plain.jpg" });
    const movie = await (await request("/api/v1/metadata/card-artwork?mediaType=movie&tvdbId=302")).json();
    assert.equal(movie.artwork.includesTitle, false);
    assert.equal(movie.artwork.logoUrl, "https://artworks.thetvdb.com/logo.png");
    const hero = await (await request("/api/v1/metadata/backdrop?mediaType=series&tvdbId=301")).json();
    assert.equal(hero.backdrop.imageUrl, "https://artworks.thetvdb.com/plain.jpg");
    for (const query of ["mediaType=book&tvdbId=1", "mediaType=movie&tvdbId=-1"]) assert.equal((await request(`/api/v1/metadata/card-artwork?${query}`)).status, 400);
    const failed = await request("/api/v1/metadata/card-artwork?mediaType=movie&tvdbId=399");
    assert.equal(failed.status, 502);
    assert.deepEqual(await failed.json(), { detail: "Artwork is temporarily unavailable." });
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.TVDB_API_KEY; else process.env.TVDB_API_KEY = previousKey;
  }
});

test("backdrop endpoint returns full-size series and movie backgrounds and validates IDs", async () => {
  const previousKey = process.env.TVDB_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.TVDB_API_KEY = "fixture-backdrop-secret";
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/login")) return Response.json({ data: { token: "fixture-art-token" } });
    if (url.endsWith("/artwork/types")) return Response.json({ data: [{ id: 3, name: "Background", recordType: "series" }, { id: 15, name: "Background", recordType: "movie" }] });
    if (url.endsWith("/series/101/extended") || url.endsWith("/movies/202/extended")) return Response.json({ data: { artworks: [{ type: url.includes("/series/") ? 3 : 15, image: "/full-background.jpg", thumbnail: "/small-thumbnail.jpg", width: 1920, height: 1080, includesText: false }] } });
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    for (const query of ["mediaType=series&tvdbId=101", "mediaType=movie&tvdbId=202"]) {
      const response = await request(`/api/v1/metadata/backdrop?${query}`);
      assert.equal(response.status, 200);
      const value = await response.json();
      assert.equal(value.backdrop.imageUrl, "https://artworks.thetvdb.com/full-background.jpg");
      assert.equal(value.backdrop.width, 1920);
    }
    assert.equal((await request("/api/v1/metadata/backdrop?mediaType=book&tvdbId=1")).status, 400);
    assert.equal((await request("/api/v1/metadata/backdrop?mediaType=movie&tvdbId=-1")).status, 400);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.TVDB_API_KEY; else process.env.TVDB_API_KEY = previousKey;
  }
});

test("renders catalog cards as direct title links", async () => {
  const previousKey = process.env.TVDB_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.TVDB_API_KEY = "fixture-tvdb-secret";
  const currentYear = String(new Date().getUTCFullYear());
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/login")) return Response.json({ status: "success", data: { token: "fixture-token" } });
    if (url.includes("/series/filter")) return Response.json({ status: "success", data: [{ id: 101, name: "Fixture Series", image: "/fixture-series.jpg", year: currentYear, overview: "Series overview", score: 100 }] });
    if (url.includes("/movies/filter")) return Response.json({ status: "success", data: [{ id: 202, name: "Fixture Movie", image: "/fixture-movie.jpg", year: currentYear, overview: "Movie overview", score: 90 }] });
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    const response = await request();
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /href="\/title\/series\/101"/);
    assert.match(html, /href="\/title\/movie\/202"/);
    const document = parseHtml(html);
    assert.ok(document.querySelector('button[aria-label="More actions for Fixture Movie"][aria-haspopup="menu"][aria-expanded="false"]'));
    assert.equal(document.querySelectorAll('button[aria-label="Add Fixture Movie to watchlist"], button[aria-label="Add Fixture Movie to playlist"]').length, 0);
    assert.equal(document.querySelectorAll("article a button").length, 0);
    assert.doesNotMatch(html, /id="continue-watching"|id="watchlist"/);
    assert.match(html, /aria-label="Featured titles"/);
    assert.match(html, /Next featured title/);
    assert.match(html, /href="\/\?tab=series"/);
    assert.match(html, /href="\/\?tab=movie"/);
    assert.doesNotMatch(html, /fixture-tvdb-secret|fixture-token/);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.TVDB_API_KEY; else process.env.TVDB_API_KEY = previousKey;
  }
});

test("title backgrounds use landscape artwork and never stretch the portrait fallback", async () => {
  const previousKey = process.env.TVDB_API_KEY, originalFetch = globalThis.fetch;
  process.env.TVDB_API_KEY = "fixture-title-landscape-key";
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/login")) return Response.json({ data: { token: "fixture-landscape-token" } });
    if (url.endsWith("/artwork/types")) return Response.json({ data: [{ id: 3, name: "Background", recordType: "series" }, { id: 15, name: "Background", recordType: "movie" }] });
    const match = /\/(series|movies)\/(990[123])\/extended/.exec(url);
    if (match) return Response.json({ data: { id: Number(match[2]), name: "Landscape fixture", image: "/portrait-poster.jpg", artworks: match[2] === "9903" ? [] : [{ type: match[1] === "series" ? 3 : 15, image: "/landscape-background.jpg", width: 1920, height: 1080 }] } });
    return Response.json({ data: {} });
  };
  try {
    for (const path of ["/title/movie/9901", "/title/series/9902", "/title/movie/9903"]) {
      const response = await request(path); assert.equal(response.status, 200);
      const document = parseHtml(await response.text());
      const background = document.querySelector('section[style*="--detail-image"]').getAttribute("style");
      assert.doesNotMatch(background, /portrait-poster/);
      assert.match(background, path.endsWith("9903") ? /--detail-image:none/ : /landscape-background\.jpg/);
      assert.ok(document.querySelector('img[src="https://artworks.thetvdb.com/portrait-poster.jpg"]'));
    }
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.TVDB_API_KEY; else process.env.TVDB_API_KEY = previousKey;
  }
});

test("caches TVDB discovery across repeated homepage loads", async () => {
  const previousKey = process.env.TVDB_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.TVDB_API_KEY = "fixture-cache-scope-secret";
  const currentYear = String(new Date().getUTCFullYear());
  let filterCalls = 0;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/login")) return Response.json({ status: "success", data: { token: "fixture-cache-token" } });
    if (url.includes("/series/filter")) { filterCalls += 1; return Response.json({ status: "success", data: [{ id: 301, name: "Cached Series", image: "/cached-series.jpg", year: currentYear, overview: "Series", score: 100 }] }); }
    if (url.includes("/movies/filter")) { filterCalls += 1; return Response.json({ status: "success", data: [{ id: 302, name: "Cached Movie", image: "/cached-movie.jpg", year: currentYear, overview: "Movie", score: 90 }] }); }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    const workerUrl = new URL("../dist/server/index.js", import.meta.url);
    workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-tvdb-cache`);
    const { default: worker } = await import(workerUrl.href);
    const env = { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } };
    const context = { waitUntil() {}, passThroughOnException() {} };
    const first = await worker.fetch(new Request("http://localhost/"), env, context);
    assert.equal(first.status, 200);
    assert.equal(filterCalls, 6);
    const second = await worker.fetch(new Request("http://localhost/?tab=series"), env, context);
    assert.equal(second.status, 200);
    assert.equal(filterCalls, 6, "the second catalog view should not reload TVDB discovery");
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.TVDB_API_KEY; else process.env.TVDB_API_KEY = previousKey;
  }
});

test("splits TV shows and movies into filtered catalog tabs", async () => {
  const previousKey = process.env.TVDB_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.TVDB_API_KEY = "fixture-tabs-tvdb-secret";
  const currentYear = String(new Date().getUTCFullYear());
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/login")) return Response.json({ status: "success", data: { token: "fixture-token" } });
    if (url.includes("/series/filter")) return Response.json({ status: "success", data: [{ id: 101, name: "Series Only", image: "/series.jpg", year: currentYear, overview: "Series", score: 100 }] });
    if (url.includes("/movies/filter")) return Response.json({ status: "success", data: [{ id: 202, name: "Movie Only", image: "/movie.jpg", year: currentYear, overview: "Movie", score: 90 }] });
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    const tv = await request("/?tab=series");
    const tvHtml = await tv.text();
    const tvMain = tvHtml.match(/<main[\s\S]*?<\/main>/)?.[0] || "";
    assert.match(tvMain, /Trending TV shows/);
    assert.match(tvMain, /Series Only/);
    assert.doesNotMatch(tvMain, /Movie Only/);
    assert.match(tvMain, /href="\/\?tab=series" aria-current="page"/);
    const movies = await request("/?tab=movie");
    const movieHtml = await movies.text();
    const movieMain = movieHtml.match(/<main[\s\S]*?<\/main>/)?.[0] || "";
    assert.match(movieMain, /Trending movies/);
    assert.match(movieMain, /Movie Only/);
    assert.doesNotMatch(movieMain, /Series Only/);
    assert.match(movieMain, /href="\/\?tab=movie" aria-current="page"/);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.TVDB_API_KEY; else process.env.TVDB_API_KEY = previousKey;
  }
});

test("renders series and episode metadata from English TVDB translations", async () => {
  const previousKey = process.env.TVDB_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.TVDB_API_KEY = "fixture-tvdb-secret";
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/login")) return Response.json({ status: "success", data: { token: "fixture-token" } });
    if (url.includes("/series/101/extended")) return Response.json({ status: "success", data: { id: 101, name: "Nombre no inglés", image: "/show.jpg", year: "2024", overview: "Descripción no inglesa", genres: [{ name: "Anime" }], episodes: [{ id: 1003, name: "Temporada nueva", number: 1, seasonNumber: 3, aired: "2026-01-01" }, { id: 1001, name: "Episodio extranjero", overview: "Sin traducir", number: 1, absoluteNumber: 13, seasonNumber: 1, image: "/episode.jpg", aired: "2024-01-01" }, { id: 1000, name: "Especial", number: 1, seasonNumber: 0, aired: "2023-01-01" }] } });
    if (url.endsWith("/series/101/translations/eng")) return Response.json({ status: "success", data: { name: "English Series", overview: "English series overview", language: "eng" } });
    if (url.includes("/series/101/episodes/default/eng")) return Response.json({ status: "success", data: { episodes: [{ id: 1003, name: "Newest Season", number: 1, seasonNumber: 3 }, { id: 1001, name: "English Episode", overview: "English episode overview", number: 1, seasonNumber: 1 }, { id: 1000, name: "English Special", number: 1, seasonNumber: 0 }] } });
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    const response = await request("/title/series/101");
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /English Series/);
    assert.match(html, /English series overview/);
    assert.match(html, /English Episode/);
    assert.match(html, /English episode overview/);
    assert.doesNotMatch(html, /Absolute 13/);
    const seasonPicker = html.match(/<select[^>]*id="season-picker-101"[\s\S]*?<\/select>/)?.[0] || "";
    assert.ok(seasonPicker.indexOf("Season 1") < seasonPicker.indexOf("Season 3"));
    assert.ok(seasonPicker.indexOf("Season 3") < seasonPicker.indexOf("Specials"));
    // Shuffle lives in the title toolbar's More options menu, not beside the season picker.
    const toolbar = html.slice(html.indexOf("data-novi-media-actions"), html.indexOf('id="episodes-title"'));
    assert.match(toolbar, /data-title-icon="more"[^>]*aria-label="More options"[^>]*aria-haspopup="menu"/);
    assert.doesNotMatch(html, /aria-label="Shuffle season"/);
    // Playback source maintenance moved to Settings > TorBox; the Title options dropdown is gone.
    assert.doesNotMatch(html, /title-management|Title options|Playback source maintenance/);
    assert.doesNotMatch(html, /Nombre no inglés|Episodio extranjero|Sin traducir/);
    const metadataResponse = await request("/api/v1/metadata/tvdb/title?mediaType=series&tvdbId=101", "application/json");
    assert.equal(metadataResponse.status, 200);
    const metadata = await metadataResponse.json();
    assert.equal(metadata.data.name, "English Series");
    assert.deepEqual(metadata.data.seasons.map((season) => season.seasonNumber), [3, 1, 0]);
    assert.equal(metadata.data.seasons[1].episodes[0].name, "English Episode");
    assert.equal(metadata.data.seasons[1].episodes[0].absoluteNumber, 13);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.TVDB_API_KEY; else process.env.TVDB_API_KEY = previousKey;
  }
});

test("search and detail posters use image_url and skip provider missing-image placeholders", async () => {
  const previousKey = process.env.TVDB_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.TVDB_API_KEY = "fixture-artwork-field-secret";
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/login")) return Response.json({ data: { token: "fixture-artwork-field-token" } });
    if (url.pathname.endsWith("/search")) return Response.json({ data: [
      { tvdb_id: "98001", type: "movie", name: "Poster Fixture", image_url: "/posters/real.jpg" },
      { tvdb_id: "98002", type: "movie", name: "Poster Fixture Alternate", thumbnail: "https://artworks.thetvdb.com/banners/images/missing/movie.jpg", image_url: "/posters/alternate.jpg" },
      { tvdb_id: "98003", type: "movie", name: "Poster Fixture Missing", image_url: "https://artworks.thetvdb.com/banners/images/missing/movie.jpg" },
    ] });
    if (url.pathname.endsWith("/movies/98001/extended")) return Response.json({ data: { id: 98001, name: "Poster Fixture", image: "https://artworks.thetvdb.com/banners/images/missing/movie.jpg", image_url: "/posters/detail.jpg" } });
    if (url.pathname.endsWith("/movies/98001/translations/eng")) return Response.json({ data: { name: "Poster Fixture" } });
    throw new Error(`Unexpected poster lookup: ${url.pathname}`);
  };
  try {
    const search = await request("/api/v1/metadata/tvdb/search?query=poster%20fixture", "application/json");
    assert.equal(search.status, 200);
    const items = (await search.json()).data;
    assert.equal(items.find(item => item.tvdbId === 98001).imageUrl, "https://artworks.thetvdb.com/posters/real.jpg");
    assert.equal(items.find(item => item.tvdbId === 98002).imageUrl, "https://artworks.thetvdb.com/posters/alternate.jpg");
    assert.equal(items.find(item => item.tvdbId === 98003).imageUrl, null);
    const detail = await request("/api/v1/metadata/tvdb/title?mediaType=movie&tvdbId=98001", "application/json");
    assert.equal(detail.status, 200);
    assert.equal((await detail.json()).data.imageUrl, "https://artworks.thetvdb.com/posters/detail.jpg");
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.TVDB_API_KEY; else process.env.TVDB_API_KEY = previousKey;
  }
});

test("returns English TVDB translations in search result cards", async () => {
  const previousKey = process.env.TVDB_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.TVDB_API_KEY = "fixture-tvdb-secret";
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/login")) return Response.json({ status: "success", data: { token: "fixture-token" } });
    if (url.includes("/search?")) return Response.json({ status: "success", data: [{ tvdb_id: "452039", type: "series", name: "도굴왕", primary_language: "kor", translations: { eng: "Tomb Raider King" }, overview: "한국어 개요", thumbnail: "/show.jpg", year: "2026" }] });
    if (url.endsWith("/series/452039/translations/eng")) return Response.json({ status: "success", data: { name: "Tomb Raider King", overview: "English overview", language: "eng" } });
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    const response = await request("/api/v1/metadata/tvdb/search?query=tomb%20raider%20king", "application/json");
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.data[0].name, "Tomb Raider King");
    assert.equal(body.data[0].overview, "English overview");
    assert.doesNotMatch(JSON.stringify(body), /도굴왕|한국어/);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.TVDB_API_KEY; else process.env.TVDB_API_KEY = previousKey;
  }
});

test("search API ranks established Pokemon titles without unnecessary fallback requests", async () => {
  const previousKey = process.env.TVDB_API_KEY;
  const originalFetch = globalThis.fetch;
  const searched = [];
  process.env.TVDB_API_KEY = "fixture-franchise-ranking-secret";
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/login")) return Response.json({ status: "success", data: { token: "fixture-franchise-token" } });
    if (url.pathname.endsWith("/search")) {
      searched.push(url.searchParams.get("query"));
      return Response.json({ status: "success", data: [
        { tvdb_id: "91001", type: "series", name: "Pokémon Violet", year: "2022", score: 0 },
        { tvdb_id: "91002", type: "movie", name: "Pokémon: The First Movie", year: "1998", score: 3000 },
        { tvdb_id: "91003", type: "series", name: "Pokémon", year: "1997", score: 10000 },
      ] });
    }
    throw new Error(`Unexpected search enrichment: ${url.pathname}`);
  };
  try {
    const response = await request("/api/v1/metadata/tvdb/search?query=Pokemon", "application/json");
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.data.map((entry) => entry.tvdbId), [91003, 91002, 91001]);
    assert.deepEqual(searched.sort(), ["Pokemon", "pokemon"]);
    const movies = await request("/api/v1/metadata/tvdb/search?query=Pokemon&type=movie", "application/json");
    assert.deepEqual((await movies.json()).data.map((entry) => entry.tvdbId), [91002]);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.TVDB_API_KEY; else process.env.TVDB_API_KEY = previousKey;
  }
});

test("catalog search sorts the whole pool before paging and reuses it for subsequent pages", async () => {
  const previousKey = process.env.TVDB_API_KEY;
  const originalFetch = globalThis.fetch;
  let calls = 0;
  process.env.TVDB_API_KEY = "fixture-paged-search-secret";
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/login")) return Response.json({ status: "success", data: { token: "fixture-paged-search-token" } });
    if (url.pathname.endsWith("/search")) {
      calls++;
      const offset = Number(url.searchParams.get("offset") || 0);
      const data = Array.from({ length: 80 }, (_, id) => ({ tvdb_id: String(92000 + id), type: id % 2 ? "series" : "movie", name: `Archive ${id}`, year: String(1900 + id) })).slice(offset, offset + 60);
      return Response.json({ status: "success", data });
    }
    throw new Error(`Unexpected optional enrichment: ${url.pathname}`);
  };
  const get = async params => {
    const response = await request(`/api/v1/metadata/tvdb/search?query=Archive&${params}`, "application/json");
    assert.equal(response.status, 200);
    return response.json();
  };
  try {
    const first = await get("sort=release-desc");
    const initialCalls = calls;
    const second = await get(`sort=release-desc&offset=${first.nextOffset}`);
    const last = await get(`sort=release-desc&offset=${second.nextOffset}`);
    assert.deepEqual([first.nextOffset, second.nextOffset, last.nextOffset], [36, 72, null]);
    assert.deepEqual([...first.data, ...second.data, ...last.data].map(i => i.tvdbId), Array.from({ length: 80 }, (_, id) => 92079 - id));
    const oldest = await get("sort=release-asc");
    assert.equal(oldest.data[0].tvdbId, 92000);
    assert.equal(calls, initialCalls, "paging and sorting reuse the cached pool without provider fanout");
    const movies = await get("type=movie&sort=release-asc");
    const moreMovies = await get(`type=movie&sort=release-asc&offset=${movies.nextOffset}`);
    assert.equal(movies.data.length + moreMovies.data.length, 40);
    assert.ok([...movies.data, ...moreMovies.data].every(i => i.mediaType === "movie"));
    assert.equal(moreMovies.nextOffset, null);
    for (const params of ["sort=bad", "offset=-1", "offset=1.5", "offset=421", "offset=Infinity"]) {
      assert.equal((await request(`/api/v1/metadata/tvdb/search?query=Archive&${params}`, "application/json")).status, 400);
    }
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.TVDB_API_KEY; else process.env.TVDB_API_KEY = previousKey;
  }
});

test("a saturated search retrieves the classic from page two before cutting results", async () => {
  const previousKey = process.env.TVDB_API_KEY;
  const originalFetch = globalThis.fetch;
  const searches = [];
  process.env.TVDB_API_KEY = "fixture-page-two-pokemon-secret";
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/login")) return Response.json({ status: "success", data: { token: "fixture-page-two-token" } });
    if (url.pathname.endsWith("/search")) {
      searches.push(url.searchParams.toString());
      const data = url.searchParams.has("offset") ? [
        { tvdb_id: "76703", type: "series", name: "ポケットモンスター", translations: { eng: "Pokémon" }, primary_language: "jpn", year: "1997" },
        { tvdb_id: "92000", type: "movie", name: "Pokémon: The First Movie", year: "1998" },
      ] : Array.from({ length: 60 }, (_, i) => ({ tvdb_id: String(92000 + i), type: "movie", name: i ? `Pokémon Playthrough ${i}` : "Pokémon: The First Movie" }));
      return Response.json({ status: "success", data });
    }
    if (url.pathname.endsWith("/series/76703/translations/eng")) return Response.json({ status: "success", data: { name: "Pokémon", overview: "The original series." } });
    throw new Error(`Unexpected fetch: ${url.pathname}`);
  };
  try {
    const response = await request("/api/v1/metadata/tvdb/search?query=pokemon", "application/json");
    assert.equal(response.status, 200);
    const items = (await response.json()).data;
    assert.equal(items[0].tvdbId, 76703);
    assert.equal(items[0].name, "Pokémon");
    assert.equal(items.length, 36);
    assert.equal(new Set(items.map(item => `${item.mediaType}:${item.tvdbId}`)).size, items.length);
    assert.equal(searches.length, 2, "one primary overflow page, no fallback fanout");
    assert.match(searches[1], /offset=60/);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.TVDB_API_KEY; else process.env.TVDB_API_KEY = previousKey;
  }
});

test("optional search overflow failure keeps the primary page usable", async () => {
  const previousKey = process.env.TVDB_API_KEY;
  const originalFetch = globalThis.fetch;
  let pages = 0;
  process.env.TVDB_API_KEY = "fixture-search-overflow-outage-secret";
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/login")) return Response.json({ status: "success", data: { token: "fixture-overflow-outage-token" } });
    if (url.pathname.endsWith("/search")) {
      pages++;
      if (url.searchParams.has("offset")) return new Response(null, { status: 503 });
      return Response.json({ status: "success", data: Array.from({ length: 60 }, (_, i) => ({ tvdb_id: String(93000 + i), type: "series", name: i ? `Batman Extras ${i}` : "Batman", year: "1966" })) });
    }
    throw new Error(`Unexpected fetch: ${url.pathname}`);
  };
  try {
    const response = await request("/api/v1/metadata/tvdb/search?query=batman", "application/json");
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data[0].name, "Batman");
    assert.equal(pages, 2);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.TVDB_API_KEY; else process.env.TVDB_API_KEY = previousKey;
  }
});

test("search expands punctuation despite an exact hit and ranks verified releases above fan matches", async () => {
  const previousKey = process.env.TVDB_API_KEY;
  const originalFetch = globalThis.fetch;
  const queries = [], baseCalls = [];
  process.env.TVDB_API_KEY = "fixture-mainstream-spelling-secret";
  const record = (id, name, extra = {}) => ({ tvdb_id: String(id), type: "movie", name, year: "2020", ...extra });
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/login")) return Response.json({ data: { token: "fixture-mainstream-token" } });
    if (url.pathname.endsWith("/search")) {
      const query = url.searchParams.get("query"); queries.push(query);
      return Response.json({ data: query === "spider-man" ? [
        record(94101, "Spider-Man: No Way Home"), record(94102, "Spider-Man: Homecoming"),
        record(94103, "Spider-Man Franchise", { type: "list" }), record(94104, "Spider-Man Fan List", { type: "list" }),
      ] : [record(94100, "Spider-Man"), record(94105, "Italian Spiderman"), record(94106, "Spider-Man: Wild Card")] });
    }
    if (url.pathname.endsWith("/lists/94103/extended")) return Response.json({ data: { isOfficial: true, entities: [{ movieId: 94101 }, { movieId: 94102 }] } });
    if (url.pathname.endsWith("/lists/94104/extended")) return Response.json({ data: { isOfficial: false, entities: [{ movieId: 94105 }] } });
    const match = /\/movies\/(\d+)$/.exec(url.pathname);
    if (match) { const id = Number(match[1]); baseCalls.push(id); return Response.json({ data: { id, score: id === 94105 ? 0 : 50000, status: { name: id === 94106 ? "Announced" : "Released" } } }); }
    throw new Error(`Unexpected fetch: ${url.pathname}`);
  };
  try {
    const response = await request("/api/v1/metadata/tvdb/search?query=spiderman", "application/json");
    assert.equal(response.status, 200);
    const items = (await response.json()).data;
    assert.equal(items[0].tvdbId, 94100);
    assert.ok(queries.includes("spider-man"));
    assert.deepEqual(new Set(items.slice(1, 3).map(item => item.tvdbId)), new Set([94101, 94102]));
    assert.ok(!items.some(item => item.tvdbId === 94106));
    assert.ok(!items.find(item => item.tvdbId === 94105).searchSignals?.officialCollection);
    assert.equal(new Set(baseCalls).size, baseCalls.length);
    assert.ok(baseCalls.length <= 16);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.TVDB_API_KEY; else process.env.TVDB_API_KEY = previousKey;
  }
});

test("search four-page retrieval preserves 24 official franchise movies with bounded enrichment", async () => {
  const previousKey = process.env.TVDB_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.TVDB_API_KEY = "fixture-full-franchise-secret";
  const offsets = [], baseCalls = [];
  let active = 0, maximum = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/login")) return Response.json({ data: { token: "fixture-full-franchise-token" } });
    if (url.pathname.endsWith("/search")) {
      const offset = Number(url.searchParams.get("offset") || 0); offsets.push(offset);
      const data = Array.from({ length: 60 }, (_, i) => ({ tvdb_id: String(95000 + offset + i), type: "series", name: `Pokémon Playthrough ${offset + i}` }));
      if (offset === 0) data[0] = { tvdb_id: "94998", type: "list", name: "Pokémon Franchise" };
      if (offset === 60) data[0] = { tvdb_id: "94999", type: "series", name: "Pokémon", year: "1997" };
      if (offset >= 120) for (let i = 0; i < 12; i++) data[i] = { tvdb_id: String(96000 + offset - 120 + i), type: "movie", name: `Pokémon the Movie: Adventure ${offset + i}`, year: "2000" };
      return Response.json({ data });
    }
    if (url.pathname.endsWith("/lists/94998/extended")) return Response.json({ data: { isOfficial: true, entities: [0, 60].flatMap(offset => Array.from({ length: 12 }, (_, i) => ({ movieId: 96000 + offset + i }))) } });
    const match = /\/(?:movies|series)\/(\d+)$/.exec(url.pathname);
    if (match) {
      const id = Number(match[1]); baseCalls.push(id); active++; maximum = Math.max(maximum, active);
      await new Promise(resolve => setImmediate(resolve)); active--;
      return Response.json({ data: { id, score: 0, status: { name: "Released" } } });
    }
    throw new Error(`Unexpected fetch: ${url.pathname}`);
  };
  try {
    const response = await request("/api/v1/metadata/tvdb/search?query=pokemon", "application/json");
    assert.equal(response.status, 200);
    const items = (await response.json()).data;
    assert.equal(items[0].tvdbId, 94999);
    assert.equal(items.filter(item => item.mediaType === "movie" && item.searchSignals?.officialCollection).length, 24);
    assert.deepEqual(offsets.sort((a,b) => a-b), [0, 60, 120, 180]);
    assert.ok(baseCalls.length <= 16);
    assert.equal(new Set(baseCalls).size, baseCalls.length);
    assert.ok(maximum <= 4);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.TVDB_API_KEY; else process.env.TVDB_API_KEY = previousKey;
  }
});

test("search recovers a complete title from a distinctive phrase when TVDB rejects the full query", async () => {
  const previousKey = process.env.TVDB_API_KEY;
  const originalFetch = globalThis.fetch;
  const searched = [];
  process.env.TVDB_API_KEY = "fixture-flexible-search-secret";
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/login")) return Response.json({ status: "success", data: { token: "fixture-flexible-token" } });
    if (url.pathname.endsWith("/search")) {
      const query = url.searchParams.get("query");
      searched.push(query);
      return Response.json({ status: "success", data: query === "brand new day" ? [{ tvdb_id: "135896", type: "movie", name: "Spider-Man: Brand New Day", primary_language: "eng", thumbnail: "/brand-new-day.jpg", year: "2026" }] : [] });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    const response = await request("/api/v1/metadata/tvdb/search?query=spiderman%20brand%20new%20day&type=movie", "application/json");
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.data[0].name, "Spider-Man: Brand New Day");
    assert.ok(searched.includes("spiderman brand new day"));
    assert.ok(searched.includes("brand new day"));
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.TVDB_API_KEY; else process.env.TVDB_API_KEY = previousKey;
  }
});

test("renders provider-style playback controls with title and exit actions", async () => {
  const response = await request("/watch/81213903/0?tvdbId=452039&mediaType=series&name=Tomb%20Raider%20King&year=2026&season=1&episode=1&episodeName=Once%20Again%20from%20the%20End");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Tomb Raider King/);
  assert.match(html, /S1 E1/);
  assert.match(html, /Once Again from the End/);
  assert.match(html, /aria-label="Close playback and return to details"/);
  assert.match(html, /aria-label="Choose subtitles"/);
  assert.match(html, /aria-label="Playback position"/);
  assert.match(html, /aria-label="Enter full screen"/);
  assert.match(html, /data-mobile-native-controls="enabled"/);
  assert.doesNotMatch(html, /<video[^>]*\scontrols(?:=|\s|>)/i);
});

test("publishes safe built-in indexer definitions", async () => {
  const response = await request("/api/v1/indexers/definitions", "application/json");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.data.map((definition) => definition.definitionId), [
    "audiobookbay",
    "1337x",
    "animetosho",
    "isohunt2",
    "limetorrents",
    "thepiratebay",
    "torrentdownloads",
    "torrentio",
    "generic-torznab",
    "generic-newznab",
    "prowlarr-torznab-proxy",
    "jackett-torznab-proxy",
    "nzbhydra-newznab-proxy",
    "cardigann-local-catalog",
  ]);
  assert.ok(body.data.every((definition) => !JSON.stringify(definition).match(/apiKey|baseUrl/i)));
  assert.equal(body.data.filter((definition) => definition.supportLevel === "catalog-only").length, 1);
  assert.deepEqual(body.data.filter((definition) => definition.defaultEnabled).map((definition) => definition.name), [
    "AudiobookBay", "1337x", "AnimeTosho", "Isohunt2", "LimeTorrents", "ThePirateBay", "TorrentDownloads", "Torrentio",
  ]);
});

test("reports built-in indexers without leaking configuration fields", async () => {
  const response = await request("/api/v1/indexers/health", "application/json");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.state, "configured");
  assert.equal(body.providers.length, 8);
  assert.equal(body.providers.find((provider) => provider.id === "audiobookbay")?.priority, 10);
  assert.ok(body.providers.every((provider) => provider.protocol === "native" && provider.enabled));
  assert.doesNotMatch(JSON.stringify(body), /apiKey|secret|token/i);
});

test("renders an accessible server configuration page", async () => {
  const response = await request("/settings");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /System Settings/);
  const document = parseHtml(html);
  assert.ok(document.querySelector('nav[aria-label="Settings sections"]'));
  const visiblePanes = document.querySelectorAll('[role="region"]').filter((pane) => pane.getAttribute("aria-label") !== "Diagnostic log records" && !pane.hasAttribute("hidden"));
  assert.equal(visiblePanes.length, 1);
  assert.equal(visiblePanes[0].getAttribute("aria-label"), "Overview");
  assert.equal(document.querySelector('[role="region"][aria-label="Tasks"]'), null, "Tasks appear only when cloud maintenance is enabled");
  assert.equal(document.querySelector('nav[aria-label="Settings sections"] a[href="#tasks"]'), null);
  assert.match(html, /Local profiles/);
  assert.match(html, /Configure Supabase/);
  assert.match(html, /Add a local profile/);
  assert.equal(document.querySelector('nav[aria-label="Settings sections"] a[href="#setup"]').textContent, "Connections & API Keys");
  assert.doesNotMatch(html, /Two machine-level values stay outside this screen/);
  assert.match(visiblePanes[0].textContent, /TVDB metadata cache/);
  assert.match(visiblePanes[0].textContent, /English subtitles/);
  for (const id of ["metadata", "subtitles", "system", "activity", "playback-runtime"]) assert.equal(document.querySelector(`nav[aria-label="Settings sections"] a[href="#${id}"]`), null);
  assert.ok(document.querySelector('nav[aria-label="Settings sections"] a[href="#diagnostics"]'));
  assert.match(html, /Layered metadata caching active/);
  assert.match(html, /Indexer/);
  assert.match(html, /TorBox/);
  assert.match(html, /href="\/"/);
});

test("separates profile identity from user streaming settings", async () => {
  const profile = await request("/account");
  assert.equal(profile.status, 200);
  const profileDocument = parseHtml(await profile.text());
  assert.ok(profileDocument.querySelector('#display-name-input'));
  const shortcuts = profileDocument.querySelector('nav[aria-label="Profile shortcuts"]');
  assert.ok(shortcuts);
  assert.deepEqual(shortcuts.querySelectorAll('h2').map(heading => heading.textContent), ["Playback", "Activity"]);
  assert.deepEqual(shortcuts.querySelectorAll('a').map(link => link.getAttribute('href')), ["/#continue-watching", "/offline.html", "/account/history", "/account/statistics"]);
  for (const href of ["/downloads", "/account/settings", "/settings", "#profile-settings"]) assert.equal(shortcuts.querySelector(`a[href="${href}"]`), null);
  assert.ok(profileDocument.querySelector('#profile-settings'), "profile management remains below the shortcuts");
  assert.equal(profileDocument.querySelector('#streaming-settings'), null);
  const settings = await request("/account/settings");
  assert.equal(settings.status, 200);
  const settingsDocument = parseHtml(await settings.text());
  assert.ok(settingsDocument.querySelector('#streaming-settings'));
  assert.equal(settingsDocument.querySelector('#display-name-input'), null);
  assert.match(settingsDocument.textContent, /User Settings/);
});

test("returns sanitized environment indexer configuration", async () => {
  const previous = process.env.NOVI_INDEXERS_JSON;
  process.env.NOVI_INDEXERS_JSON = JSON.stringify([{ id: "fixture-config", name: "Fixture Config", protocol: "torznab", baseUrl: "https://indexer.example/api", apiKey: "fixture-indexer-secret", enabled: true, priority: 20, categories: [2000], allowPrivateAddress: false }]);
  try {
    const response = await request("/api/v1/indexers/configurations", "application/json");
    assert.equal(response.status, 200);
    const body = await response.json();
    const fixture = body.configurations.find((configuration) => configuration.id === "fixture-config");
    assert.equal(fixture.endpoint, "https://indexer.example/api");
    assert.equal(fixture.credentialsConfigured, true);
    assert.doesNotMatch(JSON.stringify(body), /fixture-indexer-secret|apiKey/i);
  } finally { if (previous === undefined) delete process.env.NOVI_INDEXERS_JSON; else process.env.NOVI_INDEXERS_JSON = previous; }
});

test("searches built-in providers without requiring an external bridge", async () => {
  const response = await request("/api/v1/indexers/search?query=example", "application/json");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.providers.length, 8);
});

test("rejects invalid TorBox magnets without returning sensitive input", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-invalid-magnet`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(new Request("http://localhost/api/v1/acquisition/torbox/downloads", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ magnet: "not-a-magnet" }),
  }), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.detail, "Enter a valid BitTorrent magnet URI.");
  assert.doesNotMatch(JSON.stringify(body), /not-a-magnet|apiKey|token/i);
});






test("serves an English TorBox sidecar as browser-ready WebVTT", async () => {
  const previousTorBox = process.env.TORBOX_API_KEY;
  const previousOpenSubtitles = process.env.OPENSUBTITLES_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.TORBOX_API_KEY = "fixture-torbox-secret";
  delete process.env.OPENSUBTITLES_API_KEY;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/torrents/mylist?id=")) return Response.json({ success: true, data: { id: 99, name: "Fixture", download_state: "cached", download_finished: true, files: [{ id: 3, short_name: "Fixture.S01E01.mp4", mimetype: "video/mp4" }, { id: 4, short_name: "Fixture.S01E01.en.srt", mimetype: "application/x-subrip" }] } });
    if (url.includes("/torrents/requestdl?")) return Response.json({ success: true, data: "https://nexus-test.tb-cdn.io/fixture-subtitle" });
    if (url === "https://nexus-test.tb-cdn.io/fixture-subtitle") return new Response("1\r\n00:00:01,000 --> 00:00:03,000\r\nHello from Novi.\r\n", { headers: { "content-type": "application/x-subrip" } });
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    const workerUrl = new URL("../dist/server/index.js", import.meta.url);
    workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-torbox-subtitle`);
    const { default: worker } = await import(workerUrl.href);
    const response = await worker.fetch(new Request("http://localhost/api/v1/subtitles/english?torrentId=99&fileId=3&mediaType=series&title=Fixture&season=1&episode=1"), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^text\/vtt/);
    assert.equal(response.headers.get("x-novi-subtitle-source"), "torbox-sidecar");
    const body = await response.text();
    assert.match(body, /^WEBVTT/);
    assert.match(body, /00:00:01\.000 --> 00:00:03\.000/);
    assert.match(body, /Hello from Novi/);
    assert.doesNotMatch(body, /fixture-torbox-secret/);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousTorBox === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previousTorBox;
    if (previousOpenSubtitles === undefined) delete process.env.OPENSUBTITLES_API_KEY; else process.env.OPENSUBTITLES_API_KEY = previousOpenSubtitles;
  }
});

test("falls back to OpenSubtitles when a TorBox release has no sidecar", async () => {
  const previousTorBox = process.env.TORBOX_API_KEY;
  const previousOpenSubtitles = process.env.OPENSUBTITLES_API_KEY;
  const previousSubDl = process.env.SUBDL_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.TORBOX_API_KEY = "fixture-torbox-secret";
  process.env.OPENSUBTITLES_API_KEY = "fixture-subtitle-secret";
  delete process.env.SUBDL_API_KEY;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url.includes("/torrents/mylist?id=")) return Response.json({ success: true, data: { id: 99, name: "Fixture", download_state: "cached", download_finished: true, files: [{ id: 3, short_name: "Fixture.Movie.mp4", mimetype: "video/mp4" }] } });
    if (url.startsWith("https://api.opensubtitles.com/api/v1/subtitles?")) {
      assert.equal(new Headers(init.headers).get("api-key"), "fixture-subtitle-secret");
      assert.match(url, /languages=en/);
      assert.match(url, /imdb_id=1234567/);
      return Response.json({ data: [{ attributes: { language: "en", download_count: 100, from_trusted: true, files: [{ file_id: 55, file_name: "fixture.srt" }] } }] });
    }
    if (url === "https://api.opensubtitles.com/api/v1/download") return Response.json({ link: "https://www.opensubtitles.com/download/fixture.srt", file_name: "fixture.srt" });
    if (url === "https://www.opensubtitles.com/download/fixture.srt") return new Response("1\n00:00:02,000 --> 00:00:04,000\nExternal subtitle.\n");
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    const workerUrl = new URL("../dist/server/index.js", import.meta.url);
    workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-opensubtitles-fallback`);
    const { default: worker } = await import(workerUrl.href);
    const response = await worker.fetch(new Request("http://localhost/api/v1/subtitles/english?torrentId=99&fileId=3&mediaType=movie&title=Fixture%20Movie&year=2024&imdbId=tt1234567"), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-novi-subtitle-source"), "opensubtitles");
    const body = await response.text();
    assert.match(body, /External subtitle/);
    assert.doesNotMatch(body, /fixture-subtitle-secret/);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousTorBox === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previousTorBox;
    if (previousOpenSubtitles === undefined) delete process.env.OPENSUBTITLES_API_KEY; else process.env.OPENSUBTITLES_API_KEY = previousOpenSubtitles;
    if (previousSubDl === undefined) delete process.env.SUBDL_API_KEY; else process.env.SUBDL_API_KEY = previousSubDl;
  }
});

test("SubDL movie fallback resolves the exact title year before choosing a subtitle", async () => {
  const previousSubDl = process.env.SUBDL_API_KEY;
  const previousOpenSubtitles = process.env.OPENSUBTITLES_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.SUBDL_API_KEY = "fixture-subdl-secret";
  delete process.env.OPENSUBTITLES_API_KEY;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.startsWith("https://api.subdl.com/api/v2/movies/search?")) return Response.json({ results: [
      { sd_id: "sd2016", type: "movie", name: "Moana", year: 2016, imdb_id: "tt3521164" },
      { sd_id: "sd2026", type: "movie", name: "Moana", year: 2026, imdb_id: "tt27419466" },
    ] });
    if (url.startsWith("https://api.subdl.com/api/v2/subtitles/search?")) {
      assert.match(url, /sd_id=sd2026/);
      assert.doesNotMatch(url, /film_name=Moana/);
      return Response.json({ status: true, subtitles: [{ release_name: "Moana.2026.1080p.CAM.x264-DKS.en1", lang: "English", unpack_files: [{ name: "Moana.2026.1080p.CAM.x264-DKS.en1.srt", release_name: "Moana.2026.1080p.CAM.x264-DKS.en1", language: "EN", format: "srt", url: "/subtitle/moana-2026/file" }] }] });
    }
    if (url.startsWith("https://dl.subdl.com/subtitle/moana-2026/file")) return new Response("1\n00:00:01,000 --> 00:00:03,000\nLive-action subtitle.\n");
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    const workerUrl = new URL("../dist/server/index.js", import.meta.url);
    workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-subdl-movie-year-identity`);
    const { default: worker } = await import(workerUrl.href);
    const response = await worker.fetch(new Request("http://localhost/api/v1/subtitles/english?tvdbId=345498&mediaType=movie&title=Moana&year=2026"), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-novi-subtitle-source"), "subdl");
    assert.match(await response.text(), /Live-action subtitle/);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousSubDl === undefined) delete process.env.SUBDL_API_KEY; else process.env.SUBDL_API_KEY = previousSubDl;
    if (previousOpenSubtitles === undefined) delete process.env.OPENSUBTITLES_API_KEY; else process.env.OPENSUBTITLES_API_KEY = previousOpenSubtitles;
  }
});

test("resolves anime titles through SubDL and converts ASS episodes to WebVTT", async () => {
  const previousTorBox = process.env.TORBOX_API_KEY;
  const previousOpenSubtitles = process.env.OPENSUBTITLES_API_KEY;
  const previousSubDl = process.env.SUBDL_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.TORBOX_API_KEY = "fixture-torbox-secret";
  process.env.SUBDL_API_KEY = "fixture-subdl-secret";
  delete process.env.OPENSUBTITLES_API_KEY;
  let subtitleSearches = 0;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url.includes("/torrents/mylist?id=")) return Response.json({ success: true, data: { id: 199, name: "Tomb Raider King", download_state: "cached", download_finished: true, files: [{ id: 0, short_name: "Tomb.Raider.King.S01E01.mkv", mimetype: "video/x-matroska" }] } });
    if (url.startsWith("https://api.subdl.com/api/v2/subtitles/search?")) {
      assert.equal(new Headers(init.headers).get("authorization"), "Bearer fixture-subdl-secret");
      subtitleSearches += 1;
      if (url.includes("sd_id=sd12716556")) return Response.json({ status: true, subtitles: [{ lang: "English", full_season: true, unpack_files: [{ file_n_id: "anime-ass", name: "Tomb Raider King - Episode 01.English.ass", season: 1, episode: 1, language: "EN", format: "ass", url: "/subtitle/anime-ass/file?api_key=fixture-subdl-secret" }] }] });
      return Response.json({ status: true, subtitles: [] });
    }
    if (url.startsWith("https://api.subdl.com/api/v2/movies/search?")) return Response.json({ results: [{ sd_id: "sd12716556", type: "tv", name: "Tomb Raider King", original_name: "도굴왕", year: 2026 }] });
    if (url.startsWith("https://dl.subdl.com/subtitle/anime-ass/file")) return new Response("[Script Info]\nTitle: Fixture\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.25,0:00:03.50,Default,,0,0,0,,{\\i1}Once again{\\i0}\\Nfrom the end\n");
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    const workerUrl = new URL("../dist/server/index.js", import.meta.url);
    workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-subdl-anime-ass`);
    const { default: worker } = await import(workerUrl.href);
    const response = await worker.fetch(new Request("http://localhost/api/v1/subtitles/english?torrentId=199&fileId=0&mediaType=series&title=Tomb%20Raider%20King&year=2026&imdbId=tt32869308&season=1&episode=1"), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-novi-subtitle-source"), "subdl");
    const body = await response.text();
    assert.match(body, /^WEBVTT/);
    assert.match(body, /00:00:01\.250 --> 00:00:03\.500/);
    assert.match(body, /Once again\nfrom the end/);
    assert.doesNotMatch(body, /\\i1|fixture-subdl-secret/);
    assert.equal(subtitleSearches, 2);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousTorBox === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previousTorBox;
    if (previousOpenSubtitles === undefined) delete process.env.OPENSUBTITLES_API_KEY; else process.env.OPENSUBTITLES_API_KEY = previousOpenSubtitles;
    if (previousSubDl === undefined) delete process.env.SUBDL_API_KEY; else process.env.SUBDL_API_KEY = previousSubDl;
  }
});














test("normalizes a Torznab response without exposing its API key", async () => {
  let requestUrl = ""; const cleanups = [];
  const server = createServer((incoming, outgoing) => {
    requestUrl = incoming.url ?? "";
    outgoing.writeHead(200, { "content-type": "application/rss+xml" });
    outgoing.end(`<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0" xmlns:torznab="http://torznab.com/schemas/2015/feed">
        <channel><item>
          <title>Authorized.Test.S01E01</title>
          <guid>provider-result-1</guid>
          <pubDate>Fri, 21 Aug 2026 12:00:00 GMT</pubDate>
          <enclosure url="https://provider.invalid/download?id=1&amp;apikey=fixture-secret" length="1073741824" />
          <torznab:attr name="size" value="1073741824" />
          <torznab:attr name="category" value="5000" />
          <torznab:attr name="seeders" value="42" />
          <torznab:attr name="peers" value="51" />
        </item></channel>
      </rss>`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const configuration = JSON.stringify([{
      id: "fixture-indexer",
      name: "Fixture Indexer",
      protocol: "torznab",
      baseUrl: "https://indexer.example.test/api",
      apiKey: "fixture-secret",
      enabled: true,
      categories: [5000],
      allowPrivateAddress: false,
    }]);
    // Hosted Novi only reaches public HTTPS indexers; route that host to the local fixture.
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      const url = String(input?.url ?? input);
      return originalFetch(url.startsWith("https://indexer.example.test/") ? url.replace("https://indexer.example.test", `http://127.0.0.1:${address.port}`) : input, init);
    };
    cleanups.push(() => { globalThis.fetch = originalFetch; });
    const previousConfiguration = process.env.NOVI_INDEXERS_JSON;
    process.env.NOVI_INDEXERS_JSON = configuration;
    const response = await request("/api/v1/indexers/search?query=authorized", "application/json");
    if (previousConfiguration === undefined) delete process.env.NOVI_INDEXERS_JSON;
    else process.env.NOVI_INDEXERS_JSON = previousConfiguration;
    assert.equal(response.status, 200);
    const body = await response.json();
    const fixture = body.results.find((result) => result.providerId === "fixture-indexer");
    assert.equal(fixture.title, "Authorized.Test.S01E01");
    assert.equal(fixture.size, 1073741824);
    assert.equal(fixture.seeders, 42);
    assert.match(requestUrl, /t=search/);
    assert.match(requestUrl, /apikey=fixture-secret/);
    assert.doesNotMatch(JSON.stringify(body), /fixture-secret|sourceUrl/i);
  } finally {
    for (const cleanup of cleanups.splice(0)) cleanup();
    server.close();
    await once(server, "close");
  }
});




test("the separate library request endpoint no longer exists for anyone to find", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-no-request-endpoint`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(new Request("http://localhost/api/v1/acquisition/requests", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tvdbId: 42, mediaType: "movie", title: "Authorized Movie", scope: "title", query: "Authorized Movie" }) }), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
  assert.ok(response.status === 404 || response.status === 405, `expected the endpoint to be gone, got ${response.status}`);
});






test("the browse experience never offers a separate library request action", async () => {
  const response = await request("/");
  const html = await response.text();
  assert.doesNotMatch(html, /Request (?:series|movie|season)/i);
});




test("the shell renders the Novi mark rather than a bare wordmark", async () => {
  const response = await request("/");
  const html = await response.text();
  const root = parseHtml(html);
  assert.ok(root.querySelector('img[src="/novi-mark.svg"][alt="Novi"][data-novi-brand-artwork]'), "the protected external mark should be present");
  assert.ok(root.querySelector('link[href="/brand-colors.css"].stylus'), "brand colors stay in the extension-excluded stylesheet");
  const artwork = await readFile(new URL("../public/novi-mark.svg", import.meta.url), "utf8");
  assert.match(artwork, /linearGradient/, "the external mark carries the brand gradient");
  assert.match(artwork, /#6081ee/i, "the gradient uses the logo's deep periwinkle");
});

test("no shipped stylesheet still carries the old red brand colors", async () => {
  const { readdir, readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = fileURLToPath(new URL("../dist/client/assets/", import.meta.url));
  let files = [];
  try { files = await readdir(root); } catch { return; } // asset layout differs; the source check below still runs
  const css = files.filter((name) => name.endsWith(".css"));
  for (const name of css) {
    const text = await readFile(join(root, name), "utf8");
    assert.doesNotMatch(text, /#e50914|#ff4d2e|#ff7258/i, `${name} still contains a red brand color`);
  }
});

test("no source stylesheet still carries the old red brand colors", async () => {
  const { readdir, readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const base = fileURLToPath(new URL("../app/", import.meta.url));
  const found = [];
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const full = join(directory, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith(".css")) {
        const text = await readFile(full, "utf8");
        if (/#e50914|#ff4d2e|#ff7258|rgba\(\s*229,\s*9,\s*20|rgba\(\s*255,\s*77,\s*46/i.test(text)) found.push(full);
      }
    }
  }
  await walk(base);
  assert.deepEqual(found, [], "these stylesheets still use the old red palette");
});

test("brand assets stay reachable without a session", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-brand-assets`);
  const { default: worker } = await import(workerUrl.href);
  // The login page renders these, so a signed-out visitor must not be redirected
  // away from them.
  for (const path of ["/icon.svg", "/novi-logo.png"]) {
    const response = await worker.fetch(new Request(`http://localhost${path}`), { ASSETS: { fetch: async () => new Response("asset", { status: 200 }) } }, { waitUntil() {}, passThroughOnException() {} });
    assert.notEqual(response.status, 307, `${path} must not redirect to the login page`);
    assert.notEqual(response.status, 401, `${path} must not require authentication`);
  }
});
