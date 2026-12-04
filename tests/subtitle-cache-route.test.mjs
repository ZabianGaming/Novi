import assert from "node:assert/strict";
import { test } from "node:test";

// Its own process: the worker captures provider keys from the environment when it
// first loads, so SUBDL_API_KEY must be set before anything imports it.
test("uses SubDL first and caches the downloaded WebVTT track", async () => {
  const previousTorBox = process.env.TORBOX_API_KEY;
  const previousOpenSubtitles = process.env.OPENSUBTITLES_API_KEY;
  const previousSubDl = process.env.SUBDL_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.TORBOX_API_KEY = "fixture-torbox-secret";
  process.env.SUBDL_API_KEY = "fixture-subdl-secret";
  delete process.env.OPENSUBTITLES_API_KEY;
  let downloads = 0;
  // Saved subtitles live in Supabase (the real migrations, through the fixture).
  const { supabaseFixture } = await import("./fixtures/supabase.mjs");
  const supabase = await supabaseFixture();
  const settingsEnv = { ...supabase.env, NOVI_CONFIG_ENCRYPTION_KEY: "fixture-configuration-key-at-least-32-characters" };
  const previousEnv = Object.fromEntries(Object.keys(settingsEnv).map((key) => [key, process.env[key]]));
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url.includes("/torrents/mylist?id=")) return Response.json({ success: true, data: { id: 99, name: "Fixture", download_state: "cached", download_finished: true, files: [{ id: 3, short_name: "Fixture.Show.S01E01.mp4", mimetype: "video/mp4" }] } });
    if (url.startsWith("https://api.subdl.com/api/v2/subtitles/search?")) {
      assert.equal(new Headers(init.headers).get("authorization"), "Bearer fixture-subdl-secret");
      assert.match(url, /imdb_id=tt1234567/);
      assert.match(url, /season=1/);
      assert.match(url, /episode=1/);
      return Response.json({ status: true, subtitles: [{ lang: "English", unpack_files: [{ file_n_id: "opaque", name: "Fixture.Show.S01E01.en.srt", season: 1, episode: 1, language: "English", format: "srt", url: "/subtitle/opaque/file?api_key=fixture-subdl-secret" }] }] });
    }
    if (url.startsWith("https://dl.subdl.com/subtitle/opaque/file")) { downloads += 1; return new Response("1\n00:00:03,000 --> 00:00:05,000\nCached SubDL subtitle.\n"); }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  Object.assign(process.env, settingsEnv); delete globalThis.__NOVI_RUNTIME_CONFIGURATION__; const uninstall = supabase.install();
  try {
    const workerUrl = new URL("../dist/server/index.js", import.meta.url);
    workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-subdl-cache`);
    const { default: worker } = await import(workerUrl.href);
    const subtitleUrl = "http://localhost/api/v1/subtitles/english?torrentId=99&fileId=3&tvdbId=42&mediaType=series&title=Fixture%20Show&imdbId=tt1234567&season=1&episode=1";
    const env = { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } };
    const context = { waitUntil() {}, passThroughOnException() {} };
    const first = await worker.fetch(new Request(subtitleUrl), env, context);
    assert.equal(first.status, 200, await first.clone().text());
    assert.equal(first.headers.get("x-novi-subtitle-source"), "subdl");
    assert.equal(first.headers.get("x-novi-subtitle-cache"), "stored");
    assert.match(await first.text(), /Cached SubDL subtitle/);
    const second = await worker.fetch(new Request(subtitleUrl), env, context);
    assert.equal(second.status, 200);
    assert.equal(second.headers.get("x-novi-subtitle-cache"), "hit");
    assert.match(await second.text(), /Cached SubDL subtitle/);
    assert.equal(downloads, 1);
    assert.doesNotMatch(JSON.stringify([...second.headers]), /fixture-subdl-secret/);
  } finally {
    uninstall(); await supabase.close(); delete globalThis.__NOVI_RUNTIME_CONFIGURATION__;
    for (const [key, value] of Object.entries(previousEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    globalThis.fetch = originalFetch;
    if (previousTorBox === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previousTorBox;
    if (previousOpenSubtitles === undefined) delete process.env.OPENSUBTITLES_API_KEY; else process.env.OPENSUBTITLES_API_KEY = previousOpenSubtitles;
    if (previousSubDl === undefined) delete process.env.SUBDL_API_KEY; else process.env.SUBDL_API_KEY = previousSubDl;
  }
});
