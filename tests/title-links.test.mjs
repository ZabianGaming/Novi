import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { checkAudio, findBetterLink, letNoviManage, removeLinks, saveChosenFiles, unblockRelease } from "../modules/acquisition/link-actions.ts";
import { episodeFiles, missingKeys, reviewTitle, titleView } from "../modules/acquisition/link-review.ts";
import { prepareRelease, searchReleases } from "../modules/acquisition/release-picker.ts";
import { changeTitleLinks, listSavedTitles, readTitleLinks, undoLinkChange } from "../modules/acquisition/title-links.ts";
import { titleLinksPost } from "../modules/acquisition/title-links-api.ts";

// The real database functions, TheTVDB, TorBox and indexers replaced by fixtures.
const GB = 1_000_000_000, today = "2027-01-02", account = "a".repeat(64);
const hash = digit => digit.repeat(40), magnet = digit => "magnet:?xt=urn:btih:" + hash(digit);
const migrations = ["202611070001_torrent_curation", "202611070003_curated_link_dashboard", "202611160002_saved_media_versions", "202611160003_saved_media_default_sources", "202701020001_saved_link_management"];
const season = (number, count, aired = "2026-01-01") => ({ seasonNumber: number, episodes: Array.from({ length: count }, (_, index) => ({ tvdbId: number * 100 + index, seasonNumber: number, episodeNumber: index + 1,
  name: `Part ${index + 1}`, aired, runtimeMinutes: 60, absoluteNumber: null })) });
const show = { tvdbId: 1, mediaType: "series", name: "The Show", year: "2020", imdbId: null, imageUrl: null, runtime: 60, status: "Continuing", genres: [], seasons: [season(1, 4), season(2, 4), season(3, 4)] };
const movie = { tvdbId: 7, mediaType: "movie", name: "Example", year: "2020", imdbId: null, imageUrl: null, runtime: 120, released: "2020-01-01", status: "Released", genres: [], seasons: [] };
const episodes = (number, count = 4, { size = GB, label = "1080p", from = 1 } = {}) => Array.from({ length: count }, (_, index) => ({ name: `The.Show.S0${number}E0${index + from}.${label}.mkv`, size, mediaType: "video/x-matroska" }));
const release = (digit, title, files) => ({ digit, title, files });

async function fixture(run, { releases = [], title = show, downloads = [], tracks = [], failing = false } = {}) {
  const db = freshPGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    for (const name of migrations) await db.exec(await readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), "utf8"));
    await db.exec("set role service_role");
    const client = { rpc: (name, args) => ({ abortSignal: async () => {
      const keys = Object.keys(args), values = keys.map(key => args[key] && typeof args[key] === "object" && key !== "p_keys" ? JSON.stringify(args[key]) : args[key]);
      try { return { data: Object.values((await db.query(`select public.${name}(${keys.map((key, index) => `${key} => $${index + 1}`).join(",")})`, values)).rows[0])[0], error: null }; }
      catch (error) { return { data: null, error: { code: error.code, message: error.message } }; }
    } }) };
    const searches = [], created = [];
    const account_ = [...downloads];
    const deps = { today, connection: { client, serverId: "home", account },
      tvdb: { getTitle: async () => title, englishTranslation: async () => null },
      torbox: {
        cachedFiles: async hashes => new Map(hashes.flatMap(id => { const found = releases.find(item => hash(item.digit) === id); return found?.files ? [[id, found.files]] : []; })),
        listDownloads: async () => account_, getDownload: async id => account_.find(item => item.id === id) ?? null,
        createTorrent: async link => { created.push(link); return { jobId: null }; }, audioTracks: async () => tracks,
      },
      search: async (query, context) => {
        searches.push([query, context.season ?? null]);
        return { providers: [{ status: failing ? "failed" : "ok" }], results: releases.filter(item => !item.hidden).map(item => ({ providerId: "x", resultId: item.digit, title: item.title, sourceUrl: magnet(item.digit), protocol: "native", categories: [], seeders: 20,
          size: item.files?.reduce((sum, file) => sum + file.size, 0) ?? GB })) };
      } };
    const target = { mediaType: title.mediaType, tvdbId: title.tvdbId };
    const links = () => readTitleLinks(deps.connection, target);
    const pick = async (digit, coverage, extra = {}) => changeTitleLinks(deps.connection, target, (await links()).revision, { keys: coverage.length ? coverage : [0],
      picks: [{ hash: hash(digit), magnet: magnet(digit), title: releases.find(item => item.digit === digit)?.title ?? `Release ${digit}`, size: GB, preset: "balanced", score: 50, coverage, ...extra }] });
    await run({ deps, target, links, pick, searches, created, view: async () => titleView(title, await links()), downloads: account_,
      playing: async () => Object.fromEntries((await links()).picks.flatMap(row => row.coverage.map(key => [key, row.hash[0]]))) });
  } finally { await db.close(); }
}
const keys = number => [1, 2, 3, 4].map(episode => number * 10000 + episode);

test("a check stores problems for Needs review, and opening one season refreshes only that season", () => fixture(async ({ deps, target, pick, view }) => {
  await pick("a", keys(1)); await pick("b", keys(2)); await pick("c", [30001, 30002, 30003]);
  const { links } = await reviewTitle(target, deps);
  assert.deepEqual(links.status.problems, { 20001: { p: "fallback", h: hash("b") }, 20002: { p: "fallback", h: hash("b") }, 20003: { p: "fallback", h: hash("b") }, 20004: { p: "fallback", h: hash("b") },
    30001: { p: "uncached", h: hash("c") }, 30002: { p: "uncached", h: hash("c") }, 30003: { p: "uncached", h: hash("c") }, 30004: { p: "none" } });
  const listed = await listSavedTitles(deps.connection, { query: "show", type: "all", review: true, page: 0 });
  assert.deepEqual(listed.titles[0].review, { fallback: 4, uncached: 3, none: 1 });
  assert.equal((await view()).seasons[1].episodes[0].problem, "fallback");
  await pick("d", [30004]);
  await reviewTitle({ ...target, seasons: [3] }, deps);
  const after = (await listSavedTitles(deps.connection, { query: "", type: "series", review: true, page: 0 })).titles[0].review;
  assert.deepEqual(after, { fallback: 4, uncached: 4 }, "season 2 keeps its earlier result");
}, { releases: [release("a", "The Show S01 1080p WEB", episodes(1)), release("b", "The Show S02 720p WEB", episodes(2, 4, { label: "720p" }))] }));

test("missing episodes count only in seasons Novi is collecting, after two days", () => {
  const title = { ...show, seasons: [season(1, 4), season(2, 4), { seasonNumber: 3, episodes: [...season(3, 2).episodes, { ...season(3, 3).episodes[2], aired: "2027-01-01" }, { ...season(3, 4).episodes[3], aired: "2027-01-09" }] }] };
  const linked = new Set([10001, 20001, 20002, 30001, 30002]);
  assert.deepEqual(missingKeys(title, key => linked.has(key), today), [20003, 20004]);
});

test("a large pack is indexed by episode, and unlabelled files stay available to every episode", () => {
  const files = [...episodes(1), { name: "The Show/Season 2/Part 1.mkv", size: GB }];
  const find = episodeFiles(new Map([["x", files], ["empty", []]]));
  assert.deepEqual(find("x", 10002).map(file => file.name), ["The.Show.S01E02.1080p.mkv", "The Show/Season 2/Part 1.mkv"]);
  assert.equal(find("empty", 10001), undefined);
  assert.equal(find("gone", 10001), undefined);
});

test("finding a better link for one season replaces it with a pack, keeps a chosen episode, blocks nothing and can be undone", () => fixture(async ({ deps, target, links, pick, playing, searches, downloads }) => {
  await pick("a", [...keys(1), ...keys(2), ...keys(3)], { whole: true });
  downloads.push({ id: 9, hash: hash("e"), name: "Mine 1080p", ready: true, size: GB, files: [{ id: 1, name: "The.Show.S02E01.1080p.mkv", size: GB, streamable: true }] });
  await saveChosenFiles(target, { torrentId: 9, edition: "unrated", makeDefault: false, mappings: [{ fileId: 1, season: 2, episode: 1 }] }, deps);
  const before = await links();
  assert.equal(before.manual[0].edition, "unknown", "editions are for movies");
  const result = await findBetterLink({ ...target, seasons: [2] }, deps);
  assert.deepEqual([result.status, result.keys], ["saved", [20002, 20003, 20004]]);
  assert.deepEqual(searches, [["The Show S02", 2]]);
  const now = await playing();
  assert.deepEqual([now[10001], now[20001], now[20002], now[30001]], ["a", "a", "b", "a"]);
  assert.deepEqual([(await links()).blocked, (await links()).manual.length], [[], 1]);
  await undoLinkChange(deps.connection, result.changeId);
  assert.equal((await links()).revision, before.revision);
}, { releases: [release("a", "The Show S01-S03 720p WEB", [1, 2, 3].flatMap(number => episodes(number, 4, { label: "720p" }))), release("b", "The Show S02 1080p WEB", episodes(2)), release("c", "The Show S02 1080p HUGE", episodes(2, 4, { size: 5 * GB }))]
  .map(item => item.digit === "a" ? { ...item, hidden: true } : item) }));

test("a good season is left alone, and a busy search says so", async () => {
  const good = release("a", "The Show S01 1080p WEB", episodes(1)), same = release("b", "The Show S01 1080p AMZN", episodes(1));
  await fixture(async ({ deps, target, pick }) => {
    await pick("a", keys(1));
    assert.equal((await findBetterLink({ ...target, seasons: [1] }, deps)).status, "kept");
  }, { releases: [good, same] });
  await fixture(async ({ deps, target, pick }) => {
    await pick("a", keys(1));
    assert.equal((await findBetterLink({ ...target, seasons: [1] }, deps)).status, "busy");
  }, { releases: [{ ...good, hidden: true }], failing: true });
});

test("single links give way to a pack that covers them, even when nothing is wrong", () => fixture(async ({ deps, target, pick, links }) => {
  await pick("a", [10001]); await pick("b", [10002]);
  assert.equal((await findBetterLink({ ...target, seasons: [1] }, deps)).status, "saved");
  assert.deepEqual((await links()).picks.map(row => [row.scope, row.hash[0]]), [[10000, "c"]]);
}, { releases: [{ ...release("a", "The Show S01E01 1080p", episodes(1, 1)), hidden: true }, { ...release("b", "The Show S01E02 1080p", episodes(1, 1, { from: 2 })), hidden: true }, release("c", "The Show S01 1080p", episodes(1))] }));

test("reporting a pack from one season blocks it there only; separate links must be reported one at a time", () => fixture(async ({ deps, target, pick, links, playing }) => {
  await pick("a", [...keys(1), ...keys(2)]);
  const result = await titleLinksPost({ action: "report", ...target, seasons: [1], reason: "Wrong language" }, deps);
  assert.equal(result.status, "saved");
  assert.deepEqual((await links()).blocked.map(row => [row.hash[0], row.coverage, row.reason]), [["a", keys(1), "Wrong language"]]);
  assert.deepEqual([(await playing())[10001], (await playing())[20001]], ["b", "a"]);
  const gone = await titleLinksPost({ action: "report", ...target, seasons: [1], reason: "Poor quality" }, deps);
  assert.equal(gone.status, "blocked", "both copies are now blocked, so no link is left");
  assert.equal((await playing())[10001], undefined);
  await unblockRelease(target, deps, hash("b"));
  assert.equal((await findBetterLink({ ...target, seasons: [1] }, deps)).status, "saved");
  await pick("c", [30001]); await pick("d", [30002]);
  await assert.rejects(findBetterLink({ ...target, seasons: [3] }, deps, { reason: "Wrong language" }), /separate links/);
}, { releases: [{ ...release("a", "The Show S01-S02 1080p", [...episodes(1), ...episodes(2)]), hidden: true }, release("b", "The Show S01 1080p", episodes(1))] }));

test("a pack that may not start in English is used only when nothing else is there", async () => {
  const polish = release("b", "The Show S01 1080p WEB [ENG-Lekto..", episodes(1)), english = release("c", "The Show S01 1080p WEB", episodes(1, 3));
  const low = { ...release("a", "The Show S01 720p", episodes(1, 4, { label: "720p" })), hidden: true };
  const results = [];
  for (const [releases, saved] of [[[low, polish], true], [[low, polish, english], true], [[polish], false]]) {
    await fixture(async ({ deps, target, pick, playing }) => {
      if (saved) await pick("a", keys(1));
      results.push([(await findBetterLink({ ...target, seasons: [1] }, deps)).status, (await playing())[10001]]);
    }, { releases });
  }
  assert.deepEqual(results, [["kept", "a"], ["saved", "c"], ["saved", "b"]]);
});

test("one episode gets a single link; a fallback gives way to a better copy only", () => fixture(async ({ deps, target, pick, playing }) => {
  await pick("a", [10001]);
  const episode = { ...target, seasons: [1], episode: 1 };
  assert.equal((await findBetterLink(episode, deps)).release, "The Show S01E01 1080p WEB");
  assert.equal((await playing())[10001], "b");
  assert.equal((await findBetterLink(episode, deps)).status, "kept");
  await assert.rejects(findBetterLink({ ...target, seasons: [1], episode: 9 }, deps), /not aired/);
}, { releases: [release("a", "The Show S01E01 720p WEB", episodes(1, 1, { label: "720p" })), release("b", "The Show S01E01 1080p WEB", episodes(1, 1)), release("c", "The Show S01E01 480p WEB", episodes(1, 1, { label: "480p" }))] }));

test("audio from the file decides the language warning", async () => {
  const multi = release("a", "The Show S01 MULTI 1080p", episodes(1));
  const download = { id: 5, hash: hash("a"), name: multi.title, ready: true, files: episodes(1).map((file, id) => ({ ...file, id, streamable: true })) };
  const run = (tracks, expected) => fixture(async ({ deps, target, pick }) => {
    await pick("a", keys(1));
    assert.equal((await reviewTitle(target, deps)).links.status.problems[10002].p, "mixed");
    assert.equal((await checkAudio({ ...target, seasons: [1] }, deps)).status, "checked");
    assert.equal((await reviewTitle(target, deps)).links.status.problems[10002]?.p, expected);
  }, { releases: [multi], downloads: [download], tracks });
  await run([{ language: "fre", default: true }, { language: "eng" }], undefined);
  await run([{ language: "fre", default: true }, { language: "spa" }], "noaudio");
  await run([{ language: "und" }], "mixed");
  await fixture(async ({ deps, target, pick, created }) => {
    await pick("a", keys(1));
    assert.equal((await checkAudio({ ...target, seasons: [1] }, deps)).status, "preparing", "a release outside the account is added first");
    assert.deepEqual(created, [magnet("a")]);
  }, { releases: [multi] });
});

test("chosen files are checked for size, and a combined file can serve both of its episodes", () => fixture(async ({ deps, target, links, view, downloads }) => {
  const file = (id, name, size) => ({ id, name, size, streamable: true });
  downloads.push({ id: 9, hash: hash("e"), name: "The Show S01 1080p", ready: true, size: GB, files: [file(1, "The.Show.S01E01-E02.1080p.mkv", 2 * GB), file(2, "The.Show.S01E03.1080p.mkv", 4 * GB), file(3, "The.Show.S01E04.1080p.mkv", GB)] });
  const save = mappings => saveChosenFiles(target, { torrentId: 9, edition: "unknown", makeDefault: false, mappings }, deps);
  await assert.rejects(save([{ fileId: 2, season: 1, episode: 3 }]), /over the size limit/);
  await assert.rejects(save([{ fileId: 3, season: 1, episode: 4 }, { fileId: 3, season: 1, episode: 3 }]), /one video of its own/);
  await save([{ fileId: 1, season: 1, episode: 1 }, { fileId: 1, season: 1, episode: 2 }]);
  assert.deepEqual((await links()).manual.map(row => row.episode), [1, 2]);
  assert.deepEqual(Object.values((await view()).links).map(link => [link.source, link.episodes]), [["manual", 2]]);
  await letNoviManage({ ...target, seasons: [1] }, deps);
  assert.deepEqual([(await links()).manual.length, (await links()).picks.map(row => [row.scope, row.score])], [0, [[10000, 0]]]);
  await removeLinks({ ...target, seasons: [1], episode: 1 }, deps);
  assert.deepEqual((await links()).picks[0].coverage, [10002]);
}));

test("movie versions are found, chosen and removed separately", () => fixture(async ({ deps, target, pick, links, view, downloads }) => {
  await pick("a", []);
  downloads.push({ id: 9, hash: hash("e"), name: "Example 2020 Extended 1080p", ready: true, size: 3 * GB, files: [{ id: 1, name: "Example.2020.Extended.1080p.mkv", size: 3 * GB, streamable: true }] });
  await saveChosenFiles(target, { torrentId: 9, edition: "extended", makeDefault: false, mappings: [{ fileId: 1 }] }, deps);
  const [extended] = (await links()).manual;
  assert.equal((await view()).movie.plays, `automatic:${hash("a")}`, "the standard cut still plays");
  await assert.rejects(findBetterLink({ ...target, version: extended.id }, deps), /keep this edition/);
  assert.equal((await findBetterLink(target, deps)).release, "Example 2020 1080p WEB");
  assert.deepEqual([(await links()).picks.map(row => row.hash[0]), (await links()).manual.length], [["b"], 1]);
  await removeLinks({ ...target, version: extended.id }, deps);
  assert.deepEqual([(await links()).picks.length, (await links()).manual.length], [1, 0]);
}, { title: movie, releases: [release("a", "Example 2020 720p WEB", [{ name: "Example.2020.720p.mkv", size: 2 * GB }]), release("b", "Example 2020 1080p WEB", [{ name: "Example.2020.1080p.mkv", size: 2 * GB }])] }));

test("only a version chosen by hand can have its edition corrected", () => fixture(async ({ deps, target, links, view, downloads }) => {
  downloads.push({ id: 9, hash: hash("e"), name: "Example 2020 1080p", ready: true, size: 3 * GB, files: [{ id: 1, name: "Example.2020.1080p.mkv", size: 3 * GB, streamable: true }] });
  await saveChosenFiles(target, { torrentId: 9, edition: "unknown", makeDefault: true, mappings: [{ fileId: 1 }] }, deps);
  const [row] = (await links()).manual;
  assert.equal((await view()).movie.plays, row.id);
  await assert.rejects(titleLinksPost({ action: "edition", ...target, version: "automatic", edition: "extended" }, deps), /saved version and edition/);
  await assert.rejects(titleLinksPost({ action: "edition", ...target, version: row.id, edition: "4k" }, deps), /saved version and edition/);
}, { title: movie }));

test("requests are validated before anything is read", async () => {
  const post = body => titleLinksPost(body, {});
  for (const body of [{ action: "find" }, { action: "find", mediaType: "series", tvdbId: 1, seasons: [0] }, { action: "find", mediaType: "series", tvdbId: 1, seasons: [1, 2], episode: 1 }, { action: "report", mediaType: "movie", tvdbId: 1 },
    { action: "keep", mediaType: "movie", tvdbId: 1, hash: hash("a"), problem: "toString", keep: true }, { action: "save", mediaType: "movie", tvdbId: 1, torrentId: 1, mappings: [{ fileId: 1 }, { fileId: 2 }] }, { action: "undo", id: "1" }, { action: "nope", mediaType: "movie", tvdbId: 1 }]) {
    await assert.rejects(post(body), error => error.status === 400, JSON.stringify(body));
  }
  await assert.rejects(post({ action: "keep", mediaType: "movie", tvdbId: 1, hash: hash("a"), problem: "uncached", keep: true }), /needs another link/);
});

test("a season search offers packs by what their files really hold, and never buries them in single episodes", () => fixture(async ({ deps, target, pick }) => {
  await pick("a", keys(2));
  deps.torbox.cachedHashes = async hashes => new Set(hashes.filter(id => id !== hash("d")));
  const { releases } = await searchReleases({ ...target, seasons: [2] }, deps);
  const shape = Object.fromEntries(releases.map(item => [item.hash[0], [item.kind, item.seasons, item.wanted, item.perHour, item.fit]]));
  assert.deepEqual(shape, { a: ["season", [2], 4, 1, "good"], b: ["seasons", [1, 2], 4, 1, "good"], d: ["season", [2], null, 1, "good"], e: ["season", [2], 2, 5, "over"] });
  assert.equal(releases.find(item => item.hash === hash("a")).current, true);
  const single = await searchReleases({ ...target, seasons: [2], episode: 1 }, deps);
  assert.ok(single.releases.some(item => item.kind === "episode"));
}, { releases: [release("a", "The Show S02 1080p WEB", episodes(2)), release("b", "The Show S01-S02 1080p", [...episodes(1), ...episodes(2)]), release("c", "The Show S02E01 1080p", episodes(2, 1)), release("d", "The Show S02 1080p AMZN", episodes(2)),
  release("e", "The Show S02E01-E02 1080p", episodes(2, 2, { size: 5 * GB })), release("f", "The Show S01 1080p", episodes(1))] }));

test("preparing a release matches each aired episode to its best file, and marks shared ones", () => fixture(async ({ deps, target, downloads, created }) => {
  deps.torbox.cachedHashes = async hashes => new Set(hashes);
  assert.deepEqual(await prepareRelease(target, { magnet: magnet("b") }, deps), { preparing: null });
  assert.equal(created.length, 1);
  const file = (id, name, size = GB) => ({ id, name, size, streamable: true });
  downloads.push({ id: 9, hash: hash("b"), name: "The Show S01", ready: true, size: GB, files: [file(1, "The.Show.S01E01-E02.1080p.mkv"), file(2, "The.Show.S01E02.480p.mkv"), file(3, "The.Show.S01E02.1080p.mkv"), file(4, "sample/The.Show.S01E03.mkv"), file(5, "The.Show.S09E01.mkv")] });
  const prepared = await prepareRelease(target, { magnet: magnet("b") }, deps);
  assert.deepEqual(prepared.matches.map(match => [match.key, match.fileId, match.shared]), [[10001, 1, true], [10002, 3, false]]);
  await assert.rejects(prepareRelease(target, { torrentId: 77 }, deps), /no longer in TorBox/);
}));

test("a pack is still found behind more single episodes than are checked", () => fixture(async ({ deps, target }) => {
  const search = deps.search;
  deps.search = async (...input) => { const response = await search(...input); const [pack] = response.results;
    return { ...response, results: [...Array.from({ length: 30 }, (_, index) => ({ ...pack, resultId: `single${index}`, title: `The Show S01E0${index % 4 + 1} 1080p WEB`, size: GB, seeders: 900, sourceUrl: "magnet:?xt=urn:btih:" + String(index + 10).padStart(40, "0") })), pack] }; };
  assert.equal((await findBetterLink({ ...target, seasons: [1] }, deps)).release, "The Show S01 1080p WEB");
}, { releases: [release("b", "The Show S01 1080p WEB", episodes(1))] }));
