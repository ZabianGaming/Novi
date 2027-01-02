import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { existingCoverage, fillGaps } from "../Curator/torrent-curation-coverage.mjs";
import { checkRows, movieDue, movieSkip, planShow, settleMovie, trustedLinks } from "../Curator/torrent-curation-recheck.mjs";
import { scanTitle } from "../Curator/torrent-curation-scan.mjs";
import { acceptableSavedFile } from "../modules/profiles/streaming-profile.ts";

const hash = digit => digit.repeat(40);
const now = Date.parse("2026-12-24T12:00:00Z"), asOf = "2026-12-24";
const ago = days => new Date(now - days * 864e5).toISOString();
const day = days => ago(days).slice(0, 10);
const check = (outcome, days) => ({ outcome, checked_at: ago(days) });
const balanced = { preset: "balanced", gbPerHour: 1, hdrPreference: "auto", releaseLanguage: "english" };
const options = (mode, checks = []) => ({ mode, checks: new Map(checks), now });

const link = (digit, scope, coverage, title, observed = 90) =>
  ({ hash: hash(digit), scope, coverage, preset: "balanced", score: 500, observed_at: day(observed), novi_curated_torrents: { title } });
const show = (seasons, status = "Continuing") => ({ name: "Example Show", mediaType: "series", tvdbId: 1, year: "2020", status,
  seasons: seasons.map((airs, index) => ({ seasonNumber: index + 1, episodes: airs.map((aired, episode) =>
    ({ tvdbId: (index + 1) * 100 + episode, seasonNumber: index + 1, episodeNumber: episode + 1, aired, runtimeMinutes: 30 })) })) });
const episodeFile = (season, episode, size = 500_000_000) => ({ name: `Example.Show.S0${season}E0${episode}.1080p.mkv`, size });
const filesFor = row => row.coverage.map(key => episodeFile(Math.floor(key / 10000), key % 10000));

function showPlan(title, rows, mode, checks = [], extra = {}) {
  const saved = { manual: [], automatic: rows, preference: null };
  const cached = new Map(rows.map(row => [row.hash, filesFor(row)]));
  const context = options(mode, checks);
  return { ...planShow(title, asOf, existingCoverage(title, asOf, "balanced", saved, cached, trustedLinks(context)), { ...context, ...extra }), saved };
}
async function run(title, savedCoverage, results = {}, files = {}) {
  const searched = [];
  const result = await scanTitle(title, { preset: "balanced", asOf, savedCoverage,
    search: async query => { searched.push(query); return { results: (results[query] ?? []), providers: [{ status: "ok" }] }; },
    cachedFiles: async hashes => new Map(hashes.filter(id => files[id]).map(id => [id, files[id]])) });
  return { result, searched };
}
const release = (title, digit, size = 500_000_000) => ({ title, sourceUrl: "magnet:?xt=urn:btih:" + hash(digit), protocol: "native", categories: [], seeders: 12, size });

test("saved links share one size rule: half the target up to the preset's limit", () => {
  const movie = { mediaType: "movie", individualFile: true, runtimeMinutes: 120 };
  const fits = (title, gb, profile = balanced, context = movie) => acceptableSavedFile(title, gb * 1e9, profile, context);
  assert.equal(fits("Film.1080p.mkv", 2.4), true, "a normal 1080p file is no longer too far from the target");
  assert.equal(fits("Film.1080p.mkv", 0.9), false);
  assert.equal(fits("Film.1080p.mkv", 5), true, "larger than the target, within 3 GB per hour");
  assert.equal(fits("Film.1080p.mkv", 6.1), false);
  assert.equal(fits("Film.720p.mkv", 2), false);
  assert.equal(fits("Film.1080p.mkv", 8, { ...balanced, preset: "cinema", gbPerHour: 4 }), false, "Cinema still wants 4K");
  assert.equal(fits("Film.1080p.SDR.mkv", 2, balanced, { ...movie, hdrCapabilities: { supportsHdr10: true } }), false, "HDR screens still prefer HDR");
});

test("whole-show and season packs share the same size limit", async () => {
  const title = show([[day(400), day(393)], [day(200), day(193)]], "Ended");
  const large = 1_300_000_000;
  const all = [[1, 1], [1, 2], [2, 1], [2, 2]].map(([season, episode]) => episodeFile(season, episode, large));
  const whole = await run(title, null, { "Example Show complete": [release("Example.Show.Complete.1080p", "a")] }, { [hash("a")]: all });
  assert.deepEqual(whole.result.selections.map(pick => pick.scope), ["show"]);
  const season = await run(title, null, { "Example Show S01": [release("Example.Show.S01.1080p", "b")] }, { [hash("b")]: all.slice(0, 2) });
  assert.deepEqual(season.result.selections.map(pick => pick.scope), ["season:1"]);
  const huge = await run(title, null, { "Example Show complete": [release("Example.Show.Complete.1080p", "a")] }, { [hash("a")]: all.map(file => ({ ...file, size: 4_000_000_000 })) });
  assert.deepEqual(huge.result.selections, []);
});

test("movies are skipped by saved link, check date and mode", () => {
  const row = link("a", 0, [], "Film.2020.1080p", 10);
  const saved = { manual: [], automatic: [row] }, none = { manual: [], automatic: [] }, cached = new Map([[row.hash, []]]);
  const skip = (state, mode, checks, retry) => movieSkip({ saved: state, cached, preset: "balanced", retry, ...options(mode, checks) });
  assert.equal(skip(saved, "skip"), "saved");
  assert.equal(skip(none, "skip"), null);
  assert.equal(movieSkip({ saved, cached: new Map(), preset: "balanced", ...options("skip") }), null, "a dead link is replaced in every mode");
  assert.equal(skip(saved, "recheck", [[0, check("linked", 59)]]), "recent");
  assert.equal(skip(saved, "recheck", [[0, check("linked", 61)]]), null);
  assert.equal(skip(saved, "all", [[0, check("linked", 1)]]), null);
  assert.equal(skip(none, "recheck", [[0, check("nothing", 20)]]), "not-found");
  assert.equal(skip(none, "recheck", [[0, check("nothing", 31)]]), null);
  assert.equal(skip(none, "recheck", [[0, check("incomplete", 3)]]), null, "failing indexers earn a quick retry");
  assert.equal(skip(none, "recheck", [[0, check("nothing", 1)]], true), null, "an explicit retry searches again");
  assert.equal(skip(none, "recheck", [[0, check("linked", 1)]]), null, "a removed link is searched again");

  const due = (observed, mode, checks) => movieDue({ saved: { automatic: [link("a", 0, [], "", observed)] }, preset: "balanced", ...options(mode, checks) });
  assert.equal(due(10, "recheck"), false, "a pick without a check uses its own date");
  assert.equal(due(90, "recheck"), true);
  assert.equal(due(90, "recheck", [[0, check("linked", 5)]]), false);
  assert.equal(due(90, "skip"), false);
});

test("a recheck keeps the current movie link unless a better one is found", () => {
  const row = { hash: hash("a"), score: 500 };
  const found = pick => ({ selections: pick ? [pick] : [], missing: pick ? 0 : 1 });
  assert.equal(settleMovie(found({ hash: hash("a"), score: 900 }), row, true).kept, true);
  assert.equal(settleMovie(found({ hash: hash("b"), score: 400 }), row, true).kept, true);
  assert.equal(settleMovie(found(null), row, true).missing, 0);
  assert.equal(settleMovie(found({ hash: hash("b"), score: 900, collectionMembers: [1, 2] }), row, true).kept, true);
  assert.equal(settleMovie(found({ hash: hash("b"), score: 900 }), row, true).recheck, true);
  assert.equal(settleMovie(found({ hash: hash("b"), score: 400 }), row, false).selections.length, 1, "a link that fails the check is replaced");

  const saved = { automatic: [{ ...row, scope: 0, preset: "balanced", observed_at: day(90) }] };
  const coverage = { covered: new Set([0]), manual: new Set(), stale: [] };
  const proposal = { media_type: "movie", scope: 0, coverage: [], preset: "balanced", hash: hash("b"), score: 900 };
  assert.deepEqual(fillGaps(proposal, saved, coverage), []);
  assert.deepEqual(fillGaps({ ...proposal, recheck: true }, saved, coverage)[0].stale.map(entry => entry.hash), [hash("a")]);
  assert.deepEqual(fillGaps({ ...proposal, recheck: true, score: 500 }, saved, coverage), []);
  assert.deepEqual(fillGaps({ ...proposal, recheck: true }, saved, { ...coverage, manual: new Set([0]) }), []);
});

test("a new episode is searched alone while recent links and packs are left alone", async () => {
  const title = show([[day(400), day(393)], [day(40), day(33), day(3), "2027-01-05"]]);
  const rows = [link("a", 10000, [10001, 10002], "Example.Show.S01.1080p"), link("b", 20001, [20001], "Example.Show.S02E01.1080p"), link("c", 20002, [20002], "Example.Show.S02E02.1080p")];
  const recent = [[0, check("linked", 5)]];
  for (const mode of ["skip", "recheck"]) {
    const { result, searched } = await run(title, showPlan(title, rows, mode, recent), { "Example Show S02E03": [release("Example.Show.S02E03.1080p", "d")] });
    assert.deepEqual(searched, ["Example Show S02E03"], mode);
    assert.deepEqual(result.selections.map(pick => pick.coverage), [[20003]]);
  }
  const missed = await run(title, showPlan(title, rows, "recheck", recent));
  assert.deepEqual(missed.result.notFound, [20003]);
  const later = days => showPlan(title, rows, "recheck", [...recent, [20003, check("nothing", days)]]);
  assert.equal((await run(title, later(1))).result.skipReason, "not-found");
  assert.deepEqual((await run(title, later(2.5))).searched, ["Example Show S02E03"], "new episodes are retried after two days");
});

test("pack checks run when due and when a season finishes", async () => {
  const airing = show([[day(400), day(393)], [day(40), day(33)]]);
  const rows = [link("a", 10000, [10001, 10002], "Example.Show.S01.1080p"), link("b", 20001, [20001], "Example.Show.S02E01.1080p"), link("c", 20002, [20002], "Example.Show.S02E02.1080p")];
  const searches = async (title, mode, checks) => (await run(title, showPlan(title, rows, mode, checks))).searched;
  assert.deepEqual(await searches(airing, "recheck", [[0, check("linked", 61)]]), ["Example Show", "Example Show S02"]);
  assert.deepEqual(await searches(airing, "recheck", [[0, check("linked", 5)]]), []);
  assert.deepEqual(await searches(airing, "recheck", [[0, check("linked", 35)]]), ["Example Show", "Example Show S02"], "the season finished after the last check");
  assert.deepEqual(showPlan(airing, rows, "recheck", [[0, check("linked", 35)]]).packScopes, [20000]);
  assert.deepEqual(await searches(airing, "recheck", [[20000, check("nothing", 5)]]), [], "hosted Novi just checked this season");
  assert.deepEqual(await searches(airing, "recheck", [[20001, check("linked", 1)]]), ["Example Show", "Example Show S02"], "one episode never marks the show as checked");
  assert.deepEqual(await searches(airing, "skip"), [], "new only never upgrades");
  assert.deepEqual(showPlan(airing, rows, "recheck", [[0, check("linked", 5)]], { force: true }).packScopes, [0]);
});

test("only a whole-series pack replaces an ended show's season packs", async () => {
  const title = show([[day(400), day(393)], [day(200), day(193)]], "Ended");
  const rows = [link("a", 10000, [10001, 10002], "Example.Show.S01.1080p"), link("b", 20000, [20001, 20002], "Example.Show.S02.1080p")];
  const every = [[1, 1], [1, 2], [2, 1], [2, 2]].map(([season, episode]) => episodeFile(season, episode));
  const pack = release("Example.Show.Complete.1080p", "c");
  const whole = await run(title, showPlan(title, rows, "recheck"), { "Example Show complete": [pack] }, { [hash("c")]: every });
  assert.deepEqual(whole.result.selections.map(pick => [pick.scope, pick.coverage]), [["show", [10001, 10002, 20001, 20002]]]);
  const other = await run(title, showPlan(title, rows, "recheck"), { "Example Show": [release("Example.Show.S01.1080p.Other", "d")] }, { [hash("d")]: every.slice(0, 2) });
  assert.deepEqual(other.result.selections, []);
  assert.deepEqual(other.searched, ["Example Show complete", "Example Show"]);

  const saved = { manual: [], automatic: rows };
  const coverage = existingCoverage(title, asOf, "balanced", saved, new Map(rows.map(row => [row.hash, filesFor(row)])));
  const row = { media_type: "series", tvdb_id: 1, scope: 0, coverage: [10001, 10002, 20001, 20002], preset: "balanced", hash: hash("c"), title: pack.title };
  const [proposal] = fillGaps(row, saved, coverage);
  assert.deepEqual([proposal.coverage, proposal.replaces], [row.coverage, [hash("a"), hash("b")]]);
  assert.deepEqual(fillGaps({ ...row, scope: 10000, coverage: [10001, 10002] }, saved, coverage), []);
});

test("check dates keep the newest result and stay private to the service role", async () => {
  const db = freshPGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls");
    const sql = await readFile(new URL("../supabase/migrations/202612240001_curation_checks.sql", import.meta.url), "utf8");
    await db.exec(sql); await db.exec(sql);
    await db.exec("set role service_role");
    const record = async rows => (await db.query("select novi_record_curation_checks('home',$1) as count", [JSON.stringify(rows)])).rows[0].count;
    const target = { media_type: "series", tvdb_id: 7 };
    const row = (scope, outcome, at) => checkRows(target, "balanced", [{ scope, outcome }], at)[0];
    assert.equal(await record([row(0, "nothing", "2026-11-01T00:00:00Z"), row(0, "linked", "2026-11-02T00:00:00Z"), row(10001, "nothing", "2026-11-01T00:00:00Z")]), 2);
    assert.equal(await record([row(0, "nothing", "2026-10-01T00:00:00Z")]), 0, "an older scan never rewinds the date");
    const hosted = { ...row(10001, "linked"), source: "novi" };
    delete hosted.checked_at;
    assert.equal(await record([hosted]), 1);
    assert.deepEqual((await db.query("select scope, outcome, source from novi_curation_checks order by scope")).rows,
      [{ scope: 0, outcome: "linked", source: "curator" }, { scope: 10001, outcome: "linked", source: "novi" }]);
    await record([row(20001, "linked", "2999-01-01T00:00:00Z")]);
    assert.equal((await db.query("select count(*)::int as n from novi_curation_checks where checked_at > now()")).rows[0].n, 0);
    await assert.rejects(record([{ ...row(5, "linked"), media_type: "movie" }]));
    await db.exec("reset role; set role authenticated");
    await assert.rejects(record([]), /permission denied/);
    await assert.rejects(db.query("select * from novi_curation_checks"), /permission denied/);
  } finally { await db.close(); }
});
