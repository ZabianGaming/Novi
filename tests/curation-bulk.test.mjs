import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { bulkRun, checkScan, worthALook } from "../Curator/torrent-curation-bulk.mjs";

const hash = digit => digit.repeat(40);
const pick = (digit, title, extra = {}) => ({ hash: hash(digit), magnet: "magnet:?xt=urn:btih:" + hash(digit), title, size: 2_000_000_000, score: 100, scope: "movie", coverage: [], cached: true, ...extra });
const titles = { 1: "Alpha", 2: "Beta", 3: "Gamma", 4: "Delta" };
const tvdb = { englishTranslation: async () => null,
  getTitle: async (mediaType, tvdbId) => ({ mediaType, tvdbId, name: titles[tvdbId], year: "2020", runtime: 120, status: "Ended", seasons: [] }) };
const files = { [hash("a")]: ["Alpha.2020.1080p.mkv", "Beta.2020.1080p.mkv"], [hash("b")]: ["Wrong.1999.1080p.mkv"] };
const cachedFiles = async hashes => new Map(hashes.filter(id => files[id]).map(id => [id, files[id].map(name => ({ name, size: 2_000_000_000 }))]));

function scanDatabase(path) {
  const db = new DatabaseSync(path);
  db.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE targets (position INTEGER PRIMARY KEY, media_type TEXT, tvdb_id INTEGER, status TEXT, result TEXT, title_name TEXT)");
  db.prepare("INSERT INTO settings VALUES ('run', ?)").run(JSON.stringify({ preset: "balanced", asOf: "2026-12-28" }));
  const add = db.prepare("INSERT INTO targets VALUES (?, 'movie', ?, ?, ?, ?)");
  const result = selections => JSON.stringify({ selections, missing: 0, checks: [{ scope: 0, outcome: "linked" }] });
  add.run(1, 1, "done", result([pick("a", "Alpha Collection 1080p", { collectionMembers: [1, 2, 3] })]), "Alpha");
  add.run(2, 2, "done", result([pick("b", "Beta 2020 1080p")]), "Beta");
  add.run(3, 3, "partial", JSON.stringify({ selections: [], missing: 1 }), "Gamma");
  add.run(4, 4, "failed", null, "Delta");
  db.close();
}
async function temporary(work) {
  const directory = await mkdtemp(join(tmpdir(), "novi-bulk-"));
  try { return await work(join(directory, "run.sqlite")); } finally { await rm(directory, { recursive: true, force: true }); }
}

test("unusable proposed links are held back before publishing", () => temporary(async path => {
  scanDatabase(path);
  const first = await checkScan(path, { tvdb, cachedFiles });
  assert.deepEqual(first.links.map(link => link.name), ["Alpha"]);
  assert.deepEqual(first.held.map(item => [item.name, item.problem]), [["Beta", "file"]]);
  assert.deepEqual([first.notFound.map(item => item.name), first.failed.map(item => item.name)], [["Beta", "Gamma"], ["Delta"]]);
  const db = new DatabaseSync(path, { readOnly: true });
  const saved = db.prepare("SELECT status, result FROM targets ORDER BY position").all();
  db.close();
  assert.deepEqual(JSON.parse(saved[0].result).selections[0].collectionMembers, [1, 2], "a pack is not linked to a movie it does not hold");
  assert.deepEqual([saved[1].status, JSON.parse(saved[1].result).selections, JSON.parse(saved[1].result).checks], ["partial", [], undefined]);
  assert.equal((await checkScan(path, { tvdb, cachedFiles })).links.length, 1);
}));

test("a pack keeps the episodes playback can identify", () => temporary(async path => {
  const episode = number => ({ tvdbId: number, seasonNumber: 1, episodeNumber: number, aired: "2020-01-01", runtimeMinutes: 60 });
  const show = { englishTranslation: async () => null, getTitle: async () => ({ mediaType: "series", tvdbId: 9, name: "Show", year: "2020", seasons: [{ seasonNumber: 1, episodes: [1, 2, 3].map(episode) }] }) };
  scanDatabase(path);
  const db = new DatabaseSync(path);
  db.exec("DELETE FROM targets");
  db.prepare("INSERT INTO targets VALUES (1, 'series', 9, 'done', ?, 'Show')").run(JSON.stringify({ selections: [pick("c", "Show S01 1080p", { scope: "season:1", coverage: [10001, 10002, 10003], episodes: [1, 2, 3] })], missing: 0 }));
  db.close();
  const checked = await checkScan(path, { tvdb: show, cachedFiles: async () => new Map([[hash("c"), [1, 3].map(number => ({ name: `Show.S01E0${number}.1080p.mkv`, size: 1_000_000_000 }))]]) });
  assert.deepEqual([checked.links[0].episodes, checked.held.length, checked.missingEpisodes], [2, 0, 1]);
}));

test("a held run stops before publishing and keeps its details in files", () => temporary(async path => {
  const stages = [], output = [];
  await bulkRun({ connection: null, deps: { tvdb, cachedFiles }, target: "dev", path, scanArgs: ["--movies", "4"], hold: true, say: line => output.push(line),
    runStage: async args => { stages.push(args[0]); scanDatabase(path); } });
  assert.deepEqual(stages, ["scan"]);
  assert.match(output.join("\n"), /Held back \(1\):[\s\S]*Beta[\s\S]*Nothing published/);
  assert.match(await readFile(path.replace(".sqlite", ".review.txt"), "utf8"), /Alpha \(2020\) movie:1/);
}));

test("other cuts and unfamiliar names are listed for a look", () => {
  const movie = { mediaType: "movie", name: "Alpha", titleAliases: [], year: "2020" };
  assert.equal(worthALook({ title: "Alpha 2020 1080p BluRay" }, movie, null), null);
  assert.match(worthALook({ title: "Alpha 2020 EXTENDED 1080p" }, movie, null), /different cut/);
  assert.match(worthALook({ title: "Alfa 2020 1080p" }, movie, null), /differs/);
  assert.match(worthALook({ title: "Alpha 2020" }, movie, "fallback"), /preset/);
});
