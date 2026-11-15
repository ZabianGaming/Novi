import assert from "node:assert/strict";
import test from "node:test";
import { episodeMarkerMatch, selectBestSubDlFile } from "../modules/subtitles/selection.ts";
import { matchesOpenSubtitlesIdentity, OpenSubtitlesClient, openSubtitlesSearchParameters } from "../modules/subtitles/client.ts";
import { SubDlClient } from "../modules/subtitles/subdl.ts";
import { recentSubtitleMiss, recordSubtitleMiss, SUBTITLE_MISS_TTL_MS } from "../modules/subtitles/miss-cache.ts";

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

test("subtitle miss cache remembers clean misses for a limited time", async () => {
  const objects = new Map();
  const store = { async head(key) { return objects.get(key) ?? null; }, async put(key, _value, options) { objects.set(key, { customMetadata: options.customMetadata }); return null; } };
  const key = "subtitles/v3/en/series/1/5-3/9-1.vtt";
  assert.equal(await recentSubtitleMiss(store, key, 1_000), null);
  await recordSubtitleMiss(store, key, "sidecar:none,subdl-search:none", 1_000);
  assert.ok(objects.has("subtitles/v3/en/series/1/5-3/9-1.miss"));
  assert.equal(await recentSubtitleMiss(store, key, 1_000 + SUBTITLE_MISS_TTL_MS - 1), "sidecar:none,subdl-search:none");
  assert.equal(await recentSubtitleMiss(store, key, 1_000 + SUBTITLE_MISS_TTL_MS), null);
  assert.equal(await recentSubtitleMiss({ async head() { throw new Error("down"); } }, key), null);
  assert.equal(await recentSubtitleMiss(undefined, key), null);
});
