import assert from "node:assert/strict";
import test from "node:test";
import { episodeMarkerMatch, rankSubDlFiles, selectBestSubDlFile, subtitleReleaseScore } from "../modules/subtitles/selection.ts";
import { matchesOpenSubtitlesIdentity, OpenSubtitlesClient, openSubtitlesSearchParameters } from "../modules/subtitles/client.ts";
import { SubDlClient, subDlCandidateId } from "../modules/subtitles/subdl.ts";
import { resolveProviderSubtitle } from "../modules/subtitles/resolver.ts";
import { SubtitleProviderError } from "../modules/subtitles/client.ts";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as httpProblem from "../modules/http/problem.ts";
import { readFile } from "node:fs/promises";
import { readSubtitleCache, saveSubtitleMiss, saveSubtitleTrack, supabaseSubtitleCache, SUBTITLE_CACHE_MAX_BYTES, SUBTITLE_MISS_TTL_MS } from "../modules/subtitles/cache-store.ts";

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
  const store = {
    async read(key) { return objects.get(key) ?? null; },
    async saveTrack(key, vtt, source, choice) { objects.set(key, { vtt, source, attempts: "", checkedAt: 0, ...choice }); },
    async saveMiss(key, attempts) { objects.set(key, { vtt: null, source: "none", attempts, checkedAt: Date.now(), subtitleId: null, release: "", tried: [] }); },
  };
  assert.equal(await readSubtitleCache(store, KEY), null);
  await saveSubtitleMiss(store, KEY, "sidecar:none,subdl-search:none");
  const checkedAt = objects.get(KEY).checkedAt;
  assert.equal((await readSubtitleCache(store, KEY, checkedAt + SUBTITLE_MISS_TTL_MS - 1))?.attempts, "sidecar:none,subdl-search:none");
  assert.deepEqual((await readSubtitleCache(store, KEY, checkedAt))?.tried, []);
  assert.equal(await readSubtitleCache(store, KEY, checkedAt + SUBTITLE_MISS_TTL_MS), null, "an old miss is searched again");
  await saveSubtitleTrack(store, KEY, VTT, "subdl", { subtitleId: "subdl:/subtitle/2-2/b.zip", release: "The.Rookie.S05E03.WEB", tried: ["subdl:/subtitle/1-1/a.zip", "subdl:/subtitle/2-2/b.zip"] });
  assert.deepEqual(await readSubtitleCache(store, KEY, checkedAt + 10 * SUBTITLE_MISS_TTL_MS), { vtt: VTT, source: "subdl", attempts: "", checkedAt: 0, subtitleId: "subdl:/subtitle/2-2/b.zip", release: "The.Rookie.S05E03.WEB", tried: ["subdl:/subtitle/1-1/a.zip", "subdl:/subtitle/2-2/b.zip"] }, "saved tracks never expire by age and keep their choice");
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
  await store.saveTrack(KEY, VTT, "opensubtitles", { subtitleId: "opensubtitles:42", release: "The.Rookie.S05E03.1080p.WEB", tried: ["opensubtitles:42"] });
  assert.deepEqual(preview.rows.get(KEY), { cache_key: KEY, vtt: VTT, source: "opensubtitles", attempts: "", checked_at: "2026-11-15T12:00:00.000Z", last_used_at: "2026-11-15T12:00:00.000Z", subtitle_id: "opensubtitles:42", release_name: "The.Rookie.S05E03.1080p.WEB", tried: ["opensubtitles:42"] });
  assert.equal((await store.read(KEY)).subtitleId, "opensubtitles:42");
  assert.equal(preview.calls.some(([kind]) => kind === "rpc"), false, "preview never prunes the shared table");
  assert.equal((await store.read(KEY)).vtt, VTT);
  assert.equal(preview.calls.some(([kind]) => kind === "touch"), false, "fresh rows are not rewritten on read");
  clock += 25 * 60 * 60_000;
  await store.read(KEY);
  assert.equal(preview.rows.get(KEY).last_used_at, new Date(clock).toISOString(), "a day-old row records the play");
  await store.saveMiss("subtitles/v3/en/series/1/5-4/9-2.vtt", "subdl-search:none");
  assert.deepEqual(await store.read("subtitles/v3/en/series/1/5-4/9-2.vtt"), { vtt: null, source: "none", attempts: "subdl-search:none", checkedAt: clock, subtitleId: null, release: "", tried: [] });
  const production = fakeSupabase();
  const live = supabaseSubtitleCache({ prune: true, client: production.client, now: () => clock });
  const choice = { subtitleId: null, release: "", tried: [] };
  await live.saveTrack(KEY, VTT, "subdl", choice); await live.saveTrack(KEY, VTT, "subdl", choice);
  assert.deepEqual(production.calls.filter(([kind]) => kind === "rpc"), [["rpc", "novi_prune_subtitle_cache"]], "asks at most once per isolate window");
});

test("subtitle cache migration is additive, enforces its shape and prunes stale rows", async () => {
  const { freshPGlite } = await import("./fixtures/pglite.mjs");
  const pg = freshPGlite();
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

test("release scoring prefers the same source and service, so ad-break gaps line up", () => {
  const video = "The.Rookie.S05E03.1080p.AMZN.WEB-DL.DDP5.1.H.264-NTb";
  assert.ok(subtitleReleaseScore(video, "The.Rookie.S05E03.720p.HDTV.x264-SYNCOPY") < subtitleReleaseScore(video, "The.Rookie.S05E03.1080p.WEB.h264-GOSSIP"), "streaming beats broadcast");
  assert.ok(subtitleReleaseScore(video, "The.Rookie.S05E03.1080p.HULU.WEB-DL-FLUX") < subtitleReleaseScore(video, "The.Rookie.S05E03.720p.AMZN.WEB-DL-NTb"), "same service and group win");
  assert.equal(subtitleReleaseScore(null, "anything"), 0);
  const ranked = rankSubDlFiles(pack(["The.Rookie.S05E03.HDTV.x264-SYNCOPY.srt", "The.Rookie.S05E03.1080p.AMZN.WEB-DL-NTb.srt"]), { ...rookie, releaseName: video }, true);
  assert.deepEqual(ranked.map((entry) => entry.file.name), ["The.Rookie.S05E03.1080p.AMZN.WEB-DL-NTb.srt", "The.Rookie.S05E03.HDTV.x264-SYNCOPY.srt"]);
  assert.ok(ranked.every((entry) => entry.score > 0), "a mismatched source is ranked lower, not rejected");
});

test("SubDL candidate IDs are stable download paths", () => {
  assert.equal(subDlCandidateId("/subtitle/123-456/file.zip?api_key=secret"), "subdl:/subtitle/123-456/file.zip");
  assert.equal(subDlCandidateId("https://evil.example/subtitle/1/x"), null);
  assert.equal(subDlCandidateId("/other/1"), null);
});

test("SubDL candidates skip excluded subtitles and search every step when exhaustive", withKeys({ SUBDL_API_KEY: "test-key" }, async () => {
  const steps = [];
  const client = new SubDlClient(async (url) => {
    const value = new URL(String(url));
    if (value.pathname.endsWith("/movies/search")) return Response.json({ status: true, results: [{ sd_id: "sd-rookie", name: "The Rookie", year: 2018 }] });
    steps.push(value.searchParams.has("sd_id") ? (value.searchParams.has("episode") ? "title" : "season") : "search");
    if (value.searchParams.has("episode") && value.searchParams.has("imdb_id")) return Response.json(pack(["The.Rookie.S05E03.WEB-A.srt", "The.Rookie.S05E03.WEB-B.srt"]));
    return Response.json(pack(["The.Rookie.S05E03.WEB-C.srt", "The.Rookie.S05E03.WEB-A.srt"]));
  });
  const first = await client.candidates(rookie, []);
  assert.deepEqual(first.map((entry) => entry.release), ["The.Rookie.S05E03.WEB-A", "The.Rookie.S05E03.WEB-B"], "a season pack shows the episode file's own name");
  assert.deepEqual(steps, ["search"], "a normal search stops at the first step with results");
  steps.length = 0;
  const exclude = new Set(first.map((entry) => entry.id));
  const more = await client.candidates(rookie, [], { exclude, exhaustive: true });
  assert.deepEqual(steps, ["search", "title", "season"]);
  assert.equal(more.length, 0, "the later steps here only repeat the same download paths");
}));

test("provider resolution skips tried subtitles, moves past broken downloads and keeps the error", async () => {
  const provider = (ids, download) => ({ async candidates(_input, trace, options) { trace.push("candidates"); return ids.map((id) => ({ id, provider: "subdl", release: `release ${id}`, score: 1 })).filter((entry) => !options.exclude?.has(entry.id)); }, download });
  const working = await resolveProviderSubtitle(rookie, [["subdl", provider(["a", "b", "c"], async (candidate) => { if (candidate.id === "b") throw new SubtitleProviderError("broken", 502, "subdl_download_failed"); return `vtt ${candidate.id}`; })]], [], { exclude: new Set(["a"]) });
  assert.deepEqual(working.subtitle, { vtt: "vtt c", source: "subdl", id: "c", release: "release c" });
  const quota = await resolveProviderSubtitle(rookie, [
    ["subdl", provider(["a", "b"], async () => { throw new SubtitleProviderError("quota", 429, "subdl_quota"); })],
    ["opensubtitles", provider(["opensubtitles:1"], async () => "vtt os")],
  ], []);
  assert.equal(quota.subtitle?.source, "opensubtitles", "a quota stop falls through to the next provider");
  const none = await resolveProviderSubtitle(rookie, [["subdl", { async candidates() { throw new Error("boom"); }, async download() { assert.fail(); } }], ["opensubtitles", null]], []);
  assert.equal(none.subtitle, null);
  assert.equal(none.error?.code, "subdl_resolution_failed");
});

test("Supabase subtitle cache keeps working before the choices migration runs", async () => {
  const missing = { code: "PGRST204" };
  const writes = [];
  const client = {
    from() {
      return {
        select(columns) { return { eq() { return { async maybeSingle() { return columns.includes("subtitle_id") ? { data: null, error: { code: "42703" } } : { data: { vtt: VTT, source: "subdl", attempts: "", checked_at: "2026-11-15T00:00:00Z", last_used_at: new Date().toISOString() }, error: null }; } }; } }; },
        async upsert(row) { writes.push(row); return "subtitle_id" in row ? { error: missing } : { error: null }; },
        update() { return { async eq() { return { error: null }; } }; },
      };
    },
    async rpc() { return { error: null }; },
  };
  const store = supabaseSubtitleCache({ prune: false, client });
  assert.deepEqual(await store.read(KEY), { vtt: VTT, source: "subdl", attempts: "", checkedAt: Date.parse("2026-11-15T00:00:00Z"), subtitleId: null, release: "", tried: [] });
  await store.saveTrack(KEY, VTT, "subdl", { subtitleId: "subdl:/subtitle/1/a", release: "x", tried: ["subdl:/subtitle/1/a"] });
  assert.equal(writes.length, 2);
  assert.equal("subtitle_id" in writes[1], false, "retries without the new columns");
});

test("subtitle choices migration adds the columns and validates them", async () => {
  const { freshPGlite } = await import("./fixtures/pglite.mjs");
  const pg = freshPGlite();
  await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  await pg.exec(await readFile(new URL("../supabase/migrations/202611150003_subtitle_cache.sql", import.meta.url), "utf8"));
  await pg.query("insert into public.novi_subtitle_cache (cache_key, vtt, source) values ($1, $2, 'subdl')", [KEY, VTT]);
  const sql = await readFile(new URL("../supabase/migrations/202611150004_subtitle_choices.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /\b(alter table (?!public\.novi_subtitle_cache\b)|drop |create )/i, "touches nothing else");
  await pg.exec(sql); await pg.exec(sql);
  assert.deepEqual((await pg.query("select subtitle_id, release_name, tried from public.novi_subtitle_cache")).rows, [{ subtitle_id: null, release_name: "", tried: [] }], "existing rows keep working");
  await pg.query("update public.novi_subtitle_cache set subtitle_id = 'subdl:/subtitle/123-456/file.zip', release_name = 'The.Rookie.S05E03.WEB', tried = array['opensubtitles:42', 'subdl:/subtitle/123-456/file.zip']");
  await assert.rejects(pg.query("update public.novi_subtitle_cache set subtitle_id = 'not an id'"), /check/i);
  await assert.rejects(pg.query("update public.novi_subtitle_cache set tried = array_fill('opensubtitles:1'::text, array[51])"), /check/i);
  await pg.close();
});

test("Try another subtitle excludes what was shown and saves the new choice for the file", async () => {
  let resolvedWith = null; let saved = null;
  const cached = { vtt: VTT, source: "subdl", attempts: "", checkedAt: 0, subtitleId: "subdl:/subtitle/2/b", release: "old", tried: ["subdl:/subtitle/1/a", "subdl:/subtitle/2/b"] };
  const dependencies = {
    "@/modules/deployment/server-store": { serverStoreConfigured: () => true },
    "@/modules/subtitles/client": { OpenSubtitlesClient: class {}, subtitleFromTorBox: () => assert.fail("Sidecars are not retried") },
    "@/modules/subtitles/config": { getSubtitleConfiguration: () => ({ configured: true, subDlConfigured: true, openSubtitlesConfigured: true }) },
    "@/modules/subtitles/subdl": { SubDlClient: class {} },
    "@/modules/subtitles/resolver": { resolveProviderSubtitle: async (input, providers, trace, options) => { resolvedWith = { input, options }; return { subtitle: { vtt: "WEBVTT\n\nnew", source: "opensubtitles", id: "opensubtitles:42", release: "The.Rookie.S05E03.1080p.WEBé" }, error: null }; } },
    "@/modules/subtitles/cache-store": { supabaseSubtitleCache: () => ({}), readSubtitleCache: async () => cached, saveSubtitleTrack: async (_store, key, vtt, source, choice) => { saved = { key, vtt, source, choice }; }, saveSubtitleMiss: async () => assert.fail() },
    "@/modules/torbox/client": { TorBoxClient: class { async getDownload() { return { name: "The.Rookie.S05E03.1080p.AMZN.WEB-DL-NTb", files: [{ id: 3, name: "The.Rookie.S05E03.mkv" }] }; } async getEnglishSubtitleSource() { assert.fail("Sidecars are not retried"); } } },
    "@/modules/observability/report-failure": { reportFailure: async () => {} },
  };
  const context = { exports: {}, Response, URL, URLSearchParams, Set, fetch, require(name) { if (name === "@/modules/http/problem") return httpProblem; assert.ok(name in dependencies, name); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/api/v1/subtitles/english/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context);
  const url = "https://novi.test/api/v1/subtitles/english?title=The%20Rookie&mediaType=series&tvdbId=361753&season=5&episode=3&torrentId=9&fileId=3&tried=subdl:/subtitle/3/c,not%20valid";
  const cachedHit = await context.exports.GET(new Request(url));
  assert.equal(cachedHit.headers.get("x-novi-subtitle-cache"), "hit");
  assert.equal(cachedHit.headers.get("x-novi-subtitle-id"), "subdl:/subtitle/2/b");
  const response = await context.exports.POST(new Request(url, { method: "POST" }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-novi-subtitle-id"), "opensubtitles:42");
  assert.equal(response.headers.get("x-novi-subtitle-release"), "The.Rookie.S05E03.1080p.WEBe");
  assert.deepEqual([...resolvedWith.options.exclude].sort(), ["subdl:/subtitle/1/a", "subdl:/subtitle/2/b", "subdl:/subtitle/3/c"]);
  assert.equal(resolvedWith.options.exhaustive, true);
  assert.match(resolvedWith.input.releaseName, /AMZN\.WEB-DL-NTb The\.Rookie\.S05E03\.mkv/);
  assert.equal(saved.key, "subtitles/v3/en/series/361753/5-3/9-3.vtt");
  assert.equal(saved.choice.subtitleId, "opensubtitles:42");
  assert.equal(saved.choice.tried.at(-1), "opensubtitles:42");
  assert.equal(saved.choice.tried.length, 4);
  dependencies["@/modules/subtitles/resolver"].resolveProviderSubtitle = async () => ({ subtitle: null, error: null });
  saved = null;
  const exhausted = await context.exports.POST(new Request(url, { method: "POST" }));
  assert.equal(exhausted.status, 404);
  assert.match((await exhausted.json()).type, /english_subtitle_no_alternative$/);
  assert.equal(saved, null, "the current choice is kept");
});

test("missing provider keys and unexpected failures reach the error log (issue #43)", async () => {
  const reports = [];
  let cacheRead = async () => null;
  const dependencies = {
    "@/modules/deployment/server-store": { serverStoreConfigured: () => true },
    "@/modules/subtitles/client": { OpenSubtitlesClient: class {}, subtitleFromTorBox: () => assert.fail() },
    "@/modules/subtitles/config": { getSubtitleConfiguration: () => ({ configured: false, subDlConfigured: false, openSubtitlesConfigured: false }) },
    "@/modules/subtitles/subdl": { SubDlClient: class {} },
    "@/modules/subtitles/resolver": { resolveProviderSubtitle: async () => assert.fail("No provider is configured") },
    "@/modules/subtitles/cache-store": { supabaseSubtitleCache: () => ({}), readSubtitleCache: (...args) => cacheRead(...args), saveSubtitleTrack: async () => {}, saveSubtitleMiss: async () => assert.fail() },
    "@/modules/torbox/client": { TorBoxClient: class { async getDownload() { return null; } async getEnglishSubtitleSource() { return null; } } },
    "@/modules/observability/report-failure": { reportFailure: async (report) => { reports.push(report); } },
  };
  const context = { exports: {}, Response, URL, URLSearchParams, Set, fetch, Error, require(name) { if (name === "@/modules/http/problem") return httpProblem; assert.ok(name in dependencies, name); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/api/v1/subtitles/english/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context);
  const url = "https://novi.test/api/v1/subtitles/english?title=Bluey&mediaType=series&tvdbId=353546&season=1&episode=2&torrentId=9&fileId=3";
  const unconfigured = await context.exports.GET(new Request(url));
  assert.equal(unconfigured.status, 404);
  assert.match((await unconfigured.json()).type, /english_subtitle_unavailable$/);
  assert.deepEqual(reports.map(report => [report.code, report.severity]), [["subtitles.not_configured", "error"]]);
  cacheRead = async () => { throw new Error("Cache offline"); };
  const broken = await context.exports.POST(new Request(url, { method: "POST" }));
  assert.equal(broken.status, 502);
  assert.equal(reports.at(-1).code, "subtitles.failed");
  assert.equal(reports.at(-1).message, "Cache offline");
});
