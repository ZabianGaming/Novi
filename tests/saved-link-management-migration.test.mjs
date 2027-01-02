import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";

const server = "home", account = "a".repeat(64), hash = digit => digit.repeat(40), magnet = digit => "magnet:?xt=urn:btih:" + hash(digit);
const migrations = ["202611070001_torrent_curation", "202611070003_curated_link_dashboard", "202611160002_saved_media_versions", "202611160003_saved_media_default_sources", "202701020001_saved_link_management"];
const sql = name => readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), "utf8");
const release = (digit, extra = {}) => ({ hash: hash(digit), magnet: magnet(digit), title: `Release ${digit}`, size: 1000, preset: "balanced", score: 100, ...extra });
const version = (digit, season, episode, extra = {}) => ({ media_type: "series", tvdb_id: 1, season, episode, edition: "unknown", label: "Mine", file_path: `${digit}${episode}.mkv`, file_size: 10, torrent_id: 5, file_id: episode, ...extra });
const source = digit => ({ hash: hash(digit), magnet: magnet(digit), title: `Manual ${digit}`, size: 2000 });

async function database(run) {
  const db = freshPGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    for (const name of migrations) await db.exec(await sql(name));
    await db.exec(await sql(migrations.at(-1)));
    await db.exec("set role service_role");
    const one = async (text, values) => Object.values((await db.query(text, values)).rows[0])[0];
    const links = (type = "series", id = 1) => one("select public.novi_title_links($1,$2,$3,$4)", [server, account, type, id]);
    const change = async (body, type = "series", id = 1, revision) => one("select public.novi_change_title_links($1,$2,$3,$4,$5,$6)", [server, account, type, id, revision ?? (await links(type, id)).revision, JSON.stringify(body)]);
    await run({ db, one, links, change,
      publish: picks => one("select public.novi_publish_curated_torrents($1,$2)", [server, JSON.stringify(picks)]),
      undo: id => one("select public.novi_undo_link_change($1,$2,$3)", [server, account, id]),
      shape: async () => (await links()).picks.map(pick => [pick.scope, pick.coverage, pick.hash[0]]) });
  } finally { await db.close(); }
}
const threeSeasons = [10001, 10002, 20001, 20002, 30001, 30002];
const show = () => ({ media_type: "series", tvdb_id: 1, scope: 0, coverage: threeSeasons, ...release("a"), observed_at: "2026-12-01" });

test("one season comes out of a whole-show pack and can be put back", () => database(async ({ publish, change, undo, shape, links }) => {
  await publish([show()]);
  const before = await links();
  const saved = await change({ keys: [20001, 20002], clear: ["automatic"], picks: [{ ...release("b"), coverage: [20001, 20002] }] });
  assert.deepEqual(await shape(), [[0, [10001, 10002, 30001, 30002], "a"], [20000, [20001, 20002], "b"]]);
  assert.deepEqual((await links()).blocked, [], "replacing a link blocks nothing");
  await undo(saved.id);
  assert.equal((await links()).revision, before.revision);
  await assert.rejects(undo(saved.id), /no longer be undone/);
}));

test("independent changes undo separately, and never over a newer link", () => database(async ({ change, undo, shape, publish }) => {
  const first = await change({ keys: [40001, 40002], picks: [{ ...release("a"), coverage: [40001, 40002] }] });
  await change({ keys: [50001], picks: [{ ...release("b"), coverage: [50001] }] });
  await undo(first.id);
  assert.deepEqual(await shape(), [[50001, [50001], "b"]]);
  const removed = await change({ keys: [50001], clear: ["automatic"] });
  await publish([{ media_type: "series", tvdb_id: 1, scope: 50001, coverage: [50001], ...release("c"), observed_at: "2027-01-02" }]);
  await assert.rejects(undo(removed.id), error => error.code === "40001");
  assert.deepEqual(await shape(), [[50001, [50001], "c"]], "a failed undo changes nothing");
}));

test("a second partial pack in a season is stored per episode, and a multi-season pack per season", () => database(async ({ change, shape }) => {
  await change({ keys: [10001, 10002], picks: [{ ...release("a"), coverage: [10001, 10002] }] });
  await change({ keys: [10003, 10004], picks: [{ ...release("b"), coverage: [10003, 10004] }] });
  assert.deepEqual(await shape(), [[10000, [10001, 10002], "a"], [10003, [10003], "b"], [10004, [10004], "b"]]);
  const keys = [10001, 10002, 10003, 10004, 20001, 20002];
  await change({ keys, clear: ["automatic"], picks: [{ ...release("c"), coverage: keys }] });
  assert.deepEqual(await shape(), [[10000, [10001, 10002, 10003, 10004], "c"], [20000, [20001, 20002], "c"]]);
  await change({ keys: threeSeasons.concat(10003, 10004), clear: ["automatic"], picks: [{ ...release("d"), coverage: threeSeasons, whole: true }] });
  assert.deepEqual((await shape()).map(row => row[0]), [0]);
}));

test("a stale page saves nothing, and a change stays within its keys", () => database(async ({ change, links, shape }) => {
  const { revision } = await links();
  await change({ keys: [10001], picks: [{ ...release("a"), coverage: [10001] }] });
  await assert.rejects(change({ keys: [10001], clear: ["automatic"] }, "series", 1, revision), error => error.code === "40001");
  assert.equal((await shape()).length, 1);
  await assert.rejects(change({ keys: [10001], picks: [{ ...release("b"), coverage: [10002] }] }), /outside the change/);
  await assert.rejects(change({ keys: [10001], manual: { source: source("b"), versions: [version("b", 1, 2)] } }), /outside the change/);
  await assert.rejects(change({ keys: [0], clear: ["automatic"] }), /Invalid link keys/);
}));

test("reporting a pack from one season blocks it there only, until it is unblocked", () => database(async ({ publish, change, undo, links, shape }) => {
  await publish([show()]);
  const report = await change({ keys: [20001, 20002], clear: ["automatic"], block: [{ hash: hash("a"), title: "Release a", reason: "Wrong language" }] });
  const [blocked] = (await links()).blocked;
  assert.deepEqual([blocked.coverage, blocked.title, blocked.reason], [[20001, 20002], "Release a", "Wrong language"]);
  assert.deepEqual((await shape())[0][1], [10001, 10002, 30001, 30002], "the other seasons keep the pack");
  await assert.rejects(change({ keys: [20001], picks: [{ ...release("a"), coverage: [20001] }] }), error => error.code === "NV004");
  await change({ keys: [20001], unblock: [hash("a")] });
  assert.deepEqual((await links()).blocked[0].coverage, [20002]);
  await assert.rejects(undo(report.id), error => error.code === "40001", "the block it saved has changed");
  await change({ keys: [20002], unblock: [hash("a")] });
  assert.deepEqual((await links()).blocked, []);
}));

test("undoing a report brings the link back and lifts the block", () => database(async ({ publish, change, undo, links }) => {
  await publish([show()]);
  const before = await links();
  const report = await change({ keys: [20001, 20002], clear: ["automatic"], block: [{ hash: hash("a"), title: "Release a", reason: "Poor quality" }], picks: [{ ...release("b"), coverage: [20001, 20002] }] });
  await undo(report.id);
  assert.equal((await links()).revision, before.revision);
}));

test("a chosen link replaces the earlier choice, and undo restores it with its default", () => database(async ({ change, undo, links }) => {
  await change({ keys: [10001], manual: { source: source("a"), versions: [version("a", 1, 1)], default: true } });
  const before = await links();
  assert.equal(before.preference.default_source_hash, hash("a"));
  const saved = await change({ keys: [10001, 10002], clear: ["manual"], manual: { source: source("b"), versions: [version("b", 1, 1), version("b", 1, 2)] } });
  const after = await links();
  assert.deepEqual(after.manual.map(row => [row.episode, row.hash[0]]), [[1, "b"], [2, "b"]]);
  assert.equal(after.preference, null, "a default that no longer exists is dropped");
  await undo(saved.id);
  assert.equal((await links()).revision, before.revision);
}));

test("a movie version is replaced on its own, leaving the others", () => database(async ({ change, undo, links }) => {
  const film = (digit, edition) => ({ ...version(digit, 0, 0), media_type: "movie", tvdb_id: 7, edition, file_id: 1 });
  await change({ keys: [0], picks: [{ ...release("a"), coverage: [] }], manual: { source: source("b"), versions: [film("b", "extended")] } }, "movie", 7);
  const [extended] = (await links("movie", 7)).manual;
  const saved = await change({ keys: [0], versions: [extended.id], manual: { source: source("c"), versions: [film("c", "extended")], default: true } }, "movie", 7);
  const after = await links("movie", 7);
  assert.deepEqual([after.manual.map(row => row.hash[0]), after.picks.length], [["c"], 1]);
  await undo(saved.id);
  assert.equal((await links("movie", 7)).manual[0].id, extended.id);
}));

test("checks feed Needs review, and a kept problem leaves it until something else goes wrong", () => database(async ({ one, publish, change }) => {
  await publish([show(), { media_type: "movie", tvdb_id: 7, scope: 0, coverage: [], ...release("b"), observed_at: "2026-12-01" }]);
  const list = (review = false, search = "", type = "all") => one("select public.novi_list_saved_titles($1,$2,$3,$4,$5,25,0)", [server, account, search, type, review]);
  const check = (keys, problems, complete) => one("select public.novi_record_title_check($1,'series',1,$2,$3,$4,$5)", [server, JSON.stringify({ name: "The Show", year: "2020", aired: 7, next_air: "2027-02-01" }), keys, JSON.stringify(problems), complete]);
  const keep = (problem, value) => one("select public.novi_keep_link_problem($1,'series',1,$2,$3,$4)", [server, hash("a"), problem, value]);
  assert.deepEqual([(await list()).total, (await list()).unchecked], [2, 2]);
  const low = { p: "fallback", h: hash("a") };
  await check([], { 10001: low, 20001: low, 30003: { p: "none" } }, true);
  let [row] = (await list(true)).titles;
  assert.deepEqual([row.name, row.linked, row.links, row.seasons, row.aired, row.review], ["The Show", 6, 1, 3, 7, { fallback: 2, none: 1 }]);
  await keep("fallback", true);
  [row] = (await list(true)).titles;
  assert.deepEqual(row.review, { none: 1 });
  await check([30003], {}, false);
  assert.equal((await list(true)).titles.length, 0);
  assert.equal((await list()).needsReview, 0);
  await check([10001], { 10001: { p: "uncached", h: hash("a") } }, false);
  assert.deepEqual((await list(true)).titles[0].review, { uncached: 1 }, "a different problem shows again");
  await keep("fallback", false);
  assert.deepEqual((await list(true)).titles[0].review, { uncached: 1, fallback: 1 });
  assert.equal((await list(false, "the  SHOW")).total, 1);
  assert.equal((await list(false, "", "movie")).total, 1);
  await one("select public.novi_record_link_audio($1,'series',1,$2,'a.mkv',$3)", [server, hash("a"), JSON.stringify({ languages: ["eng"], english: true })]);
  assert.equal((await one("select public.novi_title_links($1,$2,'series',1)", [server, account])).status.audio[hash("a")]["a.mkv"].english, true);
  assert.deepEqual(await one("select public.novi_titles_to_check($1,$2,now() - interval '1 day',10)", [server, account]), [{ media_type: "movie", tvdb_id: 7 }]);
  await change({ keys: threeSeasons, clear: ["automatic"] });
  assert.deepEqual(await one("select public.novi_prune_link_history($1,$2,now() - interval '30 days',100)", [server, account]), { changes: 0, titles: 1, more: false });
}));

test("history older than the cutoff is pruned, and only the service role has access", () => database(async ({ db, one, change, links }) => {
  await change({ keys: [10001], picks: [{ ...release("a"), coverage: [10001] }] });
  await db.exec("update public.novi_link_changes set changed_at = now() - interval '31 days'");
  assert.equal((await one("select public.novi_prune_link_history($1,$2,now() - interval '30 days',100)", [server, account])).changes, 1);
  await assert.rejects(one("select public.novi_prune_link_history($1,$2,now(),100)", [server, account]), /Invalid history batch/);
  await db.exec("reset role; set role authenticated");
  await assert.rejects(links(), /permission denied/);
  await assert.rejects(db.query("select * from public.novi_link_changes"), /permission denied/);
}));
