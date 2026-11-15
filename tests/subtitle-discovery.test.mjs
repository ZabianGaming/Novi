import assert from "node:assert/strict";
import test from "node:test";
import { episodeMarkerMatch, selectBestSubDlFile } from "../modules/subtitles/selection.ts";
import { matchesOpenSubtitlesIdentity, OpenSubtitlesClient, openSubtitlesSearchParameters } from "../modules/subtitles/client.ts";
import { SubDlClient } from "../modules/subtitles/subdl.ts";
import { readFile } from "node:fs/promises";
import { r2SubtitleCache, readSubtitleCache, saveSubtitleMiss, saveSubtitleTrack, supabaseSubtitleCache, SUBTITLE_CACHE_MAX_BYTES, SUBTITLE_MISS_TTL_MS } from "../modules/subtitles/cache-store.ts";

const rookie = { mediaType: "series", title: "The Rookie", year: "2018", imdbId: "tt7587890", season: 5, episode: 3, releaseName: "The.Rookie.S05E03.1080p.WEB.h264-GOSSIP" };
const SRT = "1\n00:00:01,000 --> 00:00:02,000\nHello\n";

function withKeys(keys, run) {
  return async () => {
    const previous = { SUBDL_API_KEY: process.env.SUBDL_API_KEY, OPENSUBTITLES_API_KEY: process.env.OPENSUBTITLES_API_KEY };
    for (const [name, value] of Object.entries(keys)) process.env[name] = value;
    try { await run(); } finally { for (const [name, value] of Object.entries(previous)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; } }
  };
}
function pack(names, extra = {}) {
  return { status: true, subtitles: [{ release_name: "The.Rookie.S05.1080p.WEB", lang: "English", unpack_files: names.map((name, index) => ({ name, language: "English", format: "srt", url: `/subtitle/pack-${index}/file`, ...extra })) }] };
}

test("episode markers: accepted spellings name the target", () => {
  for (const name of ["The.Rookie.S05E03.srt", "The Rookie S5E3.srt", "the.rookie.5x03.srt", "The.Rookie.S05E02E03.srt", "The.Rookie.S05E01-03.srt", "The Rookie Season 5 Episode 3.srt", "The.Rookie.S05E03.1080p.WEB.DDP5.1.H.264.srt"]) assert.equal(episodeMarkerMatch(name, 5, 3), true, name);
});

test("episode markers: other episodes, other seasons and bare numbers do not match", () => {
  for (const name of ["The.Rookie.S04E03.srt", "The.Rookie.S05E13.srt", "The.Rookie.S05E30.srt", "The.Rookie.5x04.srt", "The.Rookie.S05E03.srt"]) assert.equal(episodeMarkerMatch(name, name.includes("S05E03") ? 4 : 5, 3), false, name);
  assert.equal(episodeMarkerMatch("Show.2018.1080p.WEB.DDP5.1.H264.srt", 5, 1), null);
  assert.equal(episodeMarkerMatch("Show.1920x1080.x264.srt", 19, 20), null);
  assert.equal(episodeMarkerMatch("[Group] Show - 03 [1080p].srt", 1, 3), true);
  assert.equal(episodeMarkerMatch("Show.Ep04.srt", 1, 3), false);
});

test("SubDL selection picks the episode out of a season pack and ignores near misses", () => {
  const names = ["The.Rookie.S05E01.srt", "The.Rookie.S05E13.srt", "The.Rookie.S04E03.srt", "The.Rookie.S05E03.srt", "The.Rookie.S05E04.srt"];
  assert.equal(selectBestSubDlFile(pack(names), rookie, true)?.name, "The.Rookie.S05E03.srt");
  assert.equal(selectBestSubDlFile(pack(["Show.S05.Complete.DDP5.1.srt"]), { ...rookie, episode: 1 }, true), undefined);
  assert.equal(selectBestSubDlFile(pack(["The.Rookie.S05E03.srt"], { season: 4, episode: 3 }), rookie, true), undefined, "provider fields contradict the season");
  assert.equal(selectBestSubDlFile(pack(["the.rookie.503.srt"], { season: "5", episode: "3" }), rookie, true)?.name, "the.rookie.503.srt", "numeric string fields confirm");
});

test("OpenSubtitles search parameters are canonical so the API does not redirect", () => {
  assert.equal(openSubtitlesSearchParameters(rookie).toString(), "episode_number=3&languages=en&order_by=download_count&order_direction=desc&parent_imdb_id=7587890&season_number=5&type=episode");
  assert.equal(openSubtitlesSearchParameters({ ...rookie, imdbId: "tt0944947" }).get("parent_imdb_id"), "944947");
  const byName = openSubtitlesSearchParameters({ ...rookie, imdbId: null });
  assert.equal(byName.get("query"), "the rookie");
  assert.equal(byName.has("year"), false, "an episode's year is its air year");
  const movie = openSubtitlesSearchParameters({ mediaType: "movie", title: "Heat", year: "1995", imdbId: "tt0113277", season: null, episode: null });
  assert.equal(movie.toString(), "imdb_id=113277&languages=en&order_by=download_count&order_direction=desc&type=movie&year=1995");
});

test("OpenSubtitles episodes match on the parent show, not the episode's title, ID or year", () => {
  const episode = { feature_type: "Episode", title: "The Hunt", movie_name: "The Rookie - S05E03 The Hunt", year: 2022, imdb_id: 21256920, parent_title: "The Rookie", parent_imdb_id: 7587890, season_number: 5, episode_number: 3 };
  assert.equal(matchesOpenSubtitlesIdentity(episode, rookie), true);
  assert.equal(matchesOpenSubtitlesIdentity({ ...episode, parent_imdb_id: 1111111 }, rookie), false);
  assert.equal(matchesOpenSubtitlesIdentity({ ...episode, episode_number: 4 }, rookie), false);
  assert.equal(matchesOpenSubtitlesIdentity({ ...episode, parent_imdb_id: undefined, parent_title: "The Rookie: Feds" }, rookie), false);
  assert.equal(matchesOpenSubtitlesIdentity({ ...episode, parent_imdb_id: undefined }, { ...rookie, imdbId: null }), true);
  assert.equal(matchesOpenSubtitlesIdentity({ title: "Heat", year: 1995, imdb_id: 113277 }, { mediaType: "movie", title: "Heat", year: "1995", imdbId: "tt0113277", season: null, episode: null }), true);
});

test("OpenSubtitles returns an episode subtitle end to end", withKeys({ OPENSUBTITLES_API_KEY: "test-key" }, async () => {
  const requests = [];
  const client = new OpenSubtitlesClient(async (url, init) => {
    requests.push(String(url));
    if (String(url).includes("/subtitles?")) return Response.json({ data: [{ attributes: { language: "en", download_count: 10, feature_details: { title: "The Hunt", year: 2022, imdb_id: 21256920, parent_title: "The Rookie", parent_imdb_id: 7587890, season_number: 5, episode_number: 3 }, files: [{ file_id: 42 }] } }] });
    if (String(url).endsWith("/download")) { assert.equal(JSON.parse(init.body).file_id, 42); return Response.json({ link: "https://www.opensubtitles.com/download/abc/file.srt" }); }
    return new Response(SRT);
  });
  const trace = [];
  const vtt = await client.englishTrack(rookie, trace);
  assert.match(vtt, /^WEBVTT/);
  assert.deepEqual(trace, ["opensubtitles:found"]);
  assert.equal(requests.length, 3);
}));

test("SubDL treats 'not found' as a miss and widens to the season pack", withKeys({ SUBDL_API_KEY: "test-key" }, async () => {
  const searches = [];
  const client = new SubDlClient(async (url) => {
    const value = new URL(String(url));
    if (value.origin === "https://dl.subdl.com") return new Response(SRT);
    if (value.pathname.endsWith("/movies/search")) return Response.json({ status: true, results: [{ sd_id: "sd-rookie", name: "The Rookie", year: 2018 }] });
    searches.push(Object.fromEntries(value.searchParams));
    if (value.searchParams.has("episode")) return Response.json({ status: false, error: "can't find subtitles" }, { status: searches.length === 1 ? 404 : 200 });
    return Response.json(pack(["The.Rookie.S05E02.srt", "The.Rookie.S05E03.srt"]));
  });
  const trace = [];
  assert.match(await client.englishTrack(rookie, trace), /^WEBVTT/);
  assert.deepEqual(trace, ["subdl-search:none", "subdl-title:none", "subdl-season:found"]);
  assert.equal(searches[0].imdb_id, "tt7587890");
  assert.equal(searches[1].sd_id, "sd-rookie");
  assert.equal(searches[2].sd_id, "sd-rookie");
  assert.equal(searches[2].season, "5");
  assert.equal("episode" in searches[2], false);
}));

test("SubDL still reports real failures", withKeys({ SUBDL_API_KEY: "test-key" }, async () => {
  await assert.rejects(new SubDlClient(async () => Response.json({ status: false, error: "Invalid API key" }, { status: 401 })).englishTrack(rookie), { code: "subdl_search_failed", message: "SubDL rejected the configured API key." });
  await assert.rejects(new SubDlClient(async () => Response.json({ status: false, error: { message: "Rate limited" } }, { status: 429 })).englishTrack(rookie), { code: "subdl_quota" });
  await assert.rejects(new SubDlClient(async () => Response.json({ status: false, error: "Server overloaded" })).englishTrack(rookie), { code: "subdl_search_failed", message: "Server overloaded" });
}));

const KEY = "subtitles/v3/en/series/361753/5-3/9-1.vtt";
const VTT = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello\n";

test("subtitle cache serves saved tracks and remembers misses only for the TTL", async () => {
  const objects = new Map();
  const bucket = {
    async get(key) { const value = objects.get(key); return value && value.body !== "" ? { body: new Response(value.body).body, customMetadata: value.customMetadata, uploaded: new Date(0) } : null; },
    async head(key) { return objects.get(key) ?? null; },
    async put(key, body, options) { objects.set(key, { body, customMetadata: options.customMetadata }); return null; },
  };
  const store = r2SubtitleCache(bucket);
  assert.equal(await readSubtitleCache(store, KEY), null);
  await saveSubtitleMiss(store, KEY, "sidecar:none,subdl-search:none");
  const checkedAt = Number(objects.get(KEY.replace(/\.vtt$/, ".miss")).customMetadata.checkedAt);
  assert.equal((await readSubtitleCache(store, KEY, checkedAt + SUBTITLE_MISS_TTL_MS - 1))?.attempts, "sidecar:none,subdl-search:none");
  assert.equal(await readSubtitleCache(store, KEY, checkedAt + SUBTITLE_MISS_TTL_MS), null, "an old miss is searched again");
  await saveSubtitleTrack(store, KEY, VTT, "subdl");
  assert.deepEqual(await readSubtitleCache(store, KEY, checkedAt + 10 * SUBTITLE_MISS_TTL_MS), { vtt: VTT, source: "subdl", attempts: "", checkedAt: 0 }, "saved tracks never expire by age");
  await saveSubtitleTrack(store, "subtitles/v3/en/series/1/1-1/1-1.vtt", "x".repeat(SUBTITLE_CACHE_MAX_BYTES + 1), "subdl");
  assert.equal(objects.has("subtitles/v3/en/series/1/1-1/1-1.vtt"), false, "oversized tracks are not saved");
  assert.equal(await readSubtitleCache({ async read() { throw new Error("down"); } }, KEY), null);
  await saveSubtitleTrack({ async saveTrack() { throw new Error("down"); } }, KEY, VTT, "subdl");
  assert.equal(await readSubtitleCache(null, KEY), null);
});

function fakeSupabase(rows = new Map()) {
  const calls = [];
  return { rows, calls, client: {
    from(table) {
      assert.equal(table, "novi_subtitle_cache");
      return {
        select() { return { eq(_column, key) { return { async maybeSingle() { calls.push(["read", key]); return { data: rows.get(key) ?? null, error: null }; } }; } }; },
        async upsert(row, options) { assert.equal(options.onConflict, "cache_key"); calls.push(["upsert", row.cache_key]); rows.set(row.cache_key, { ...row }); return { error: null }; },
        update(values) { return { async eq(_column, key) { calls.push(["touch", key]); rows.set(key, { ...rows.get(key), ...values }); return { error: null }; } }; },
      };
    },
    async rpc(name) { calls.push(["rpc", name]); return { data: 0, error: null }; },
  } };
}

test("Supabase subtitle cache saves, touches and prunes only when allowed", async () => {
  let clock = Date.parse("2026-11-15T12:00:00Z");
  const preview = fakeSupabase();
  const store = supabaseSubtitleCache({ prune: false, client: preview.client, now: () => clock });
  await store.saveTrack(KEY, VTT, "opensubtitles");
  assert.deepEqual(preview.rows.get(KEY), { cache_key: KEY, vtt: VTT, source: "opensubtitles", attempts: "", checked_at: "2026-11-15T12:00:00.000Z", last_used_at: "2026-11-15T12:00:00.000Z" });
  assert.equal(preview.calls.some(([kind]) => kind === "rpc"), false, "preview never prunes the shared table");
  assert.equal((await store.read(KEY)).vtt, VTT);
  assert.equal(preview.calls.some(([kind]) => kind === "touch"), false, "fresh rows are not rewritten on read");
  clock += 25 * 60 * 60_000;
  await store.read(KEY);
  assert.equal(preview.rows.get(KEY).last_used_at, new Date(clock).toISOString(), "a day-old row records the play");
  await store.saveMiss("subtitles/v3/en/series/1/5-4/9-2.vtt", "subdl-search:none");
  assert.deepEqual(await store.read("subtitles/v3/en/series/1/5-4/9-2.vtt"), { vtt: null, source: "none", attempts: "subdl-search:none", checkedAt: clock });
  const production = fakeSupabase();
  const live = supabaseSubtitleCache({ prune: true, client: production.client, now: () => clock });
  await live.saveTrack(KEY, VTT, "subdl"); await live.saveTrack(KEY, VTT, "subdl");
  assert.deepEqual(production.calls.filter(([kind]) => kind === "rpc"), [["rpc", "novi_prune_subtitle_cache"]], "asks at most once per isolate window");
});

test("subtitle cache migration is additive, enforces its shape and prunes stale rows", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const pg = new PGlite();
  await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  const sql = await readFile(new URL("../supabase/migrations/202611150003_subtitle_cache.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /\b(alter table (?!public\.novi_subtitle_cache)|drop |create or replace function (?!public\.novi_prune_subtitle_cache))/i, "touches nothing else");
  await pg.exec(sql); await pg.exec(sql);
  const insert = (key, vtt, source, usedDaysAgo = 0) => pg.query("insert into public.novi_subtitle_cache (cache_key, vtt, source, checked_at, last_used_at) values ($1, $2, $3, now() - make_interval(days => $4::int), now() - make_interval(days => $4::int))", [key, vtt, source, usedDaysAgo]);
  await insert(KEY, VTT, "subdl");
  await insert("subtitles/v3/en/movie/12/title-title/7-0.vtt", VTT, "subdl", 120);
  await insert("subtitles/v3/en/series/12/1-2/7-0.vtt", null, "none", 8);
  await insert("subtitles/v3/en/series/12/1-3/7-0.vtt", null, "none", 1);
  await insert("subtitles/v3/en/series/12/1-1/0f7c2a54-1d3e-4b8a-9c2f-6a1b2c3d4e5f-asset.vtt", VTT, "embedded");
  await assert.rejects(insert("subtitles/v3/en/series/12/1-1/../x.vtt", VTT, "subdl"), /check/i);
  await assert.rejects(insert("subtitles/v3/en/series/12/1-4/7-0.vtt", null, "subdl"), /check/i, "a miss must say source none");
  await assert.rejects(insert("subtitles/v3/en/series/12/1-5/7-0.vtt", VTT, "torrent"), /check/i);
  assert.equal((await pg.query("select public.novi_prune_subtitle_cache() as removed")).rows[0].removed, 2);
  assert.equal((await pg.query("select public.novi_prune_subtitle_cache() as removed")).rows[0].removed, -1, "at most once a day");
  assert.deepEqual((await pg.query("select cache_key from public.novi_subtitle_cache order by 1")).rows.map((row) => row.cache_key), [
    "subtitles/v3/en/series/12/1-1/0f7c2a54-1d3e-4b8a-9c2f-6a1b2c3d4e5f-asset.vtt", "subtitles/v3/en/series/12/1-3/7-0.vtt", KEY,
  ]);
  const grants = await pg.query("select grantee from information_schema.role_table_grants where table_name like 'novi_subtitle_cache%' and grantee in ('anon','authenticated')");
  assert.equal(grants.rows.length, 0);
  await pg.close();
});
