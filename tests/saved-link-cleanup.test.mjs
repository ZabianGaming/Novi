import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { candidateScore } from "../modules/acquisition/playback-profile.ts";
import { rankEligibleReleases } from "../modules/acquisition/release-selection.ts";
import { evaluateReleaseIdentity } from "../modules/acquisition/release-identity.ts";
import { acceptsPlaybackLanguage, mayStartInAnotherLanguage, withoutTitle } from "../modules/acquisition/release-language.ts";
import { unwantedRelease } from "../modules/acquisition/unwanted-release.ts";
import { auditLinks, createCleanupJobs, linkProblem, parseTitleReference, resolveTitle, retryTitle } from "../Curator/torrent-curation-cleanup.mjs";
import { scanTitle } from "../Curator/torrent-curation-scan.mjs";

const hash = digit => digit.repeat(40);
const magnet = digit => "magnet:?xt=urn:btih:" + hash(digit);
const account = "a".repeat(64);
const file = (name, size = 2_000_000_000) => ({ name, size });

test("theater recordings, 3D and RiffTrax copies are recognised by release name", () => {
  for (const [title, reason] of [
    ["Deadpool And Wolverine 2024 1080p NEW REPACK TELESYNC x264 AAC - HushRips", "theater"], ["Smile 2022 1080p HDTS x264 AAC", "theater"],
    ["Movie.2026.1080p.HDCAM.x264", "theater"], ["Movie 2026 CAM 1080p", "theater"], ["Movie.2026.TS.1080p", "theater"], ["Movie.2026.HQ.CAMRip", "theater"],
    ["Movie.2026.DVDScr.x264", "theater"],
    ["Avatar.2009.3D.1080p.BluRay.Half-SBS.x264.AAC-ETRG", "3d"], ["Men In Black 3 (2012) 3D HSBS 1080p BluRay", "3d"], ["Movie 2012 1080p H-SBS", "3d"],
    ["Fantastic Four Duology 2005-2007 1080p Rifftrax 6ch 2ch V2", "rifftrax"],
  ]) assert.equal(unwantedRelease(title), reason, title);
  for (const title of ["Movie.2024.1080p.BluRay.DTS.x264", "Movie.2024.1080p.ts", "Movie.2024.ts", "Running Man E700 1080p SBS", "Movie 2024 1080p WEB-DL with Commentary", "Camp Rock 2008 1080p WEB-DL"]) {
    assert.equal(unwantedRelease(title), null, title);
  }
});

test("a title's words are removed only as whole words, in order, whatever separates them", () => {
  for (const [value, title, rest] of [["Dual Survival S01 DUAL", "Dual Survival", " S01 DUAL"], ["Saw.3D.2010", "Saw", ".3D.2010"], ["Sawyer Saw", "Saw", "Sawyer "], ["saw SAW x", "Saw", "  x"],
    ["Shang-Chi.and.the.Legend.2021", "Shang-Chi and the Legend", ".2021"], ["12 12 12", "12 12", " 12"], ["Show 2020", "---", "Show 2020"], ["Show 2020", undefined, "Show 2020"]]) {
    assert.equal(withoutTitle(value, title), rest, value);
  }
  assert.equal(mayStartInAnotherLanguage("Special Ops Lioness [S01-S03] [1080p] [ENG-Lekto..", ["Lioness"]), true);
  assert.equal(mayStartInAnotherLanguage("Lektor S01 1080p", ["Lektor"]), false);
});

test("a title's own words never make its releases unwanted", () => {
  assert.equal(unwantedRelease("Step.Up.3D.2010.1080p.BluRay.x264", ["Step Up 3D"]), null);
  assert.equal(unwantedRelease("Saw.3D.2010.1080p.BluRay", ["Saw", "Saw 3D"]), null);
  assert.equal(unwantedRelease("Cam.2018.1080p.WEB-DL", ["Cam"]), null);
  assert.equal(unwantedRelease("Step.Up.3D.2010.3D.HSBS.1080p", ["Step Up 3D"]), "3d");
});

test("live searches use an unwanted copy only when nothing else matches, and rank dual Latin releases last", () => {
  const input = { title: "Example", year: "2020", mediaType: "movie", query: "Example 2020" };
  const candidate = title => ({ title, categories: [], sourceUrl: magnet("a"), protocol: "native", seeders: 10, size: 2_000_000_000 });
  const profile = { quality: 8, efficientSize: 8, streaming: { preset: "balanced", gbPerHour: 1, releaseLanguage: "english" } };
  const names = titles => rankEligibleReleases(titles.map(candidate), input, profile).map(item => item.title);
  assert.deepEqual(names(["Example 2020 1080p HDTS x264", "Example 2020 720p WEB-DL", "Example 2020 3D HSBS 1080p"]), ["Example 2020 720p WEB-DL"]);
  assert.deepEqual(names(["Example 2020 1080p HDTS x264"]), ["Example 2020 1080p HDTS x264"]);
  const plain = candidateScore(candidate("Example 2020 1080p"), profile, null, { mediaType: "movie", runtimeMinutes: 120 });
  const latin = candidateScore(candidate("Example 2020 1080p Dual Lat"), profile, null, { mediaType: "movie", runtimeMinutes: 120 });
  assert.ok(latin < plain && latin >= 0);
});

test("with English audio wanted, every ordinary copy outranks a MULTI or DUAL one", () => {
  const input = { title: "Lioness", titleAliases: ["Special Ops: Lioness"], year: "2023", mediaType: "series", query: "Lioness S02E07", season: 2, episode: 7 };
  const multi = "Special Ops Lioness S02E07 MULTI 1080p WEB X264-HiggsBoson", dual = "Lioness S02E07 1080p WEB-DL DUAL 5 1", plain = "Lioness 2023 S02E07 720p WEB h264-DiRT";
  const candidate = ([title, size], index) => ({ title, size, categories: [], sourceUrl: magnet(String(index + 1)), protocol: "native", seeders: 10 });
  const names = (releaseLanguage, context = input) => rankEligibleReleases([[multi, 895_973_141], [dual, 842_010_358], [plain, 362_991_806]].map(candidate), context,
    { quality: 8, efficientSize: 8, streaming: { preset: "balanced", gbPerHour: 1, releaseLanguage } }).map(item => item.title);
  assert.deepEqual(names("english"), [plain, dual, multi]);
  assert.deepEqual(names("any"), [dual, multi, plain]);
});

const movie = { name: "Example", titleAliases: [], year: "2020", mediaType: "movie", tvdbId: 7, runtime: 120, seasons: [] };
const row = { media_type: "movie", tvdb_id: 7, scope: 0, coverage: [], preset: "balanced", hash: hash("a"), score: 100, observed_at: "2026-12-28" };

test("a saved link reports its most serious problem", () => {
  const good = "Example 2020 1080p BluRay x264";
  assert.equal(linkProblem(row, good, [file("Example.2020.1080p.mkv")], movie), null);
  assert.equal(linkProblem(row, good, undefined, movie), "uncached");
  assert.equal(linkProblem(row, "Пример / Example (2020) 1080p | HDrezka Studio", [file("Example.2020.1080p.mkv")], movie), "language");
  assert.equal(linkProblem(row, good, [file("Something.Else.2020.1080p.mkv")], movie), "file");
  assert.equal(linkProblem(row, good, [file("Example.2020.1080p.mkv", 60_000_000_000)], movie), "over");
  assert.equal(linkProblem(row, "Example 2020 720p BluRay", [file("Example.2020.720p.mkv")], movie), "fallback");
  assert.equal(linkProblem(row, good, [file("Example.2020.1080p.mkv", 5_500_000_000)], movie), null, "a larger copy is not a problem");
  assert.equal(linkProblem(row, "Example Collection 1080p", [file("Example.2020.1080p.HDTS.mkv")], movie), "theater");
  assert.equal(linkProblem(row, "Example 2020 1080p Dual Lat", [file("Example.2020.1080p.mkv")], movie), "mixed");
  assert.equal(linkProblem(row, "Example 2020 MULTI 1080p", [file("Example.2020.1080p.mkv")], movie), "mixed");
  assert.equal(linkProblem(row, "Example 2020 MULTI 1080p", [file("Example.2020.1080p.mkv")], { ...movie, genres: ["Anime"] }), null, "dual audio is normal for anime");
  assert.equal(linkProblem(row, good, [file("Other.Name.2020.1080p.mkv")], { ...movie, titleAliases: ["Other Name"] }), null);
});

test("years, language codes and extras inside a title do not hide its files", () => {
  for (const [name, title, year] of [["2012.2009.2160p.UHD", "2012", "2009"], ["1917.2019.1080p", "1917", "2019"], ["2001.A.Space.Odyssey.1968.1080p", "2001: A Space Odyssey", "1968"],
    ["Blade.Runner.2049.2017.1080p", "Blade Runner 2049", "2017"], ["Wonder Woman 1984 (2020) 2160p", "Wonder Woman 1984", "2020"], ["Example 2020 1080p", "Example", "2020"]]) {
    assert.equal(evaluateReleaseIdentity(name, { title, year, mediaType: "movie" }).accepted, true, name);
  }
  assert.equal(evaluateReleaseIdentity("Blade.Runner.1982.1080p", { title: "Blade Runner 2049", year: "2017", mediaType: "movie" }).accepted, false);
  assert.equal(evaluateReleaseIdentity("Night at the Museum Trilogy 2006 2009 2014", { title: "Night at the Museum Trilogy", mediaType: "movie" }).accepted, true);
  const chi = "Shang-Chi.and.the.Legend.of.the.Ten.Rings.2021.1080p";
  assert.equal(acceptsPlaybackLanguage(`${chi}/${chi}.mkv`, false, "english", "Shang-Chi and the Legend of the Ten Rings"), true);
  assert.equal(acceptsPlaybackLanguage(`${chi}.CHI/${chi}.mkv`, false, "english", "Shang-Chi and the Legend of the Ten Rings"), false);
  const alien = { ...movie, name: "E.T. The Extra-Terrestrial", year: "1982" };
  assert.equal(linkProblem(row, "E.T the Extra Terrestrial 1982 1080p", [file("E.T the Extra Terrestrial 1982 1080p.mkv")], alien), null);
  assert.equal(linkProblem(row, "Example 2020 1080p", [file("Extras/Example.2020.1080p.mkv")], movie), "file");
});

test("a movie scan never falls back to a cached release that names no matching file", async () => {
  const search = async () => ({ providers: [{ status: "ok" }], results: [{ title: "Example 2020 1080p", sourceUrl: magnet("b"), protocol: "native", categories: [], seeders: 50, size: 2_000_000_000 }] });
  const scan = files => scanTitle(movie, { preset: "balanced", asOf: "2026-12-28", search, cachedFiles: async hashes => new Map(hashes.map(id => [id, files])) });
  assert.equal((await scan([file("Unrelated.1999.1080p.mkv")])).selections.length, 0);
  assert.equal((await scan([file("Example.2020.1080p.mkv", 60_000_000_000)])).selections.length, 0, "a copy over the limit is never saved");
  assert.equal((await scan([file("Example.2020.720p.mkv")])).selections.length, 1, "a lower-quality copy is, when nothing better exists");
});

/** Enough of the Supabase client for the cleanup's reads. */
function fakeClient(tables, calls = []) {
  return { calls, rpc: (name, args) => {
      if (name !== "novi_title_links") calls.push([name, args]);
      const data = name === "novi_title_links" ? { revision: "r1", picks: tables.novi_curated_torrent_picks ?? [], manual: [] } : name === "novi_change_title_links" ? { id: "c1" } : 1;
      return Object.assign(Promise.resolve({ data, error: null }), { abortSignal: async () => ({ data, error: null }) });
    },
    from: table => {
      let rows = tables[table] ?? [];
      const query = { select: () => query, order: () => query, range: () => query,
        eq: (key, value) => { rows = rows.filter(item => !(key in item) || item[key] === value); return query; },
        abortSignal: async () => ({ data: rows, error: null }) };
      return query;
    } };
}
const connection = client => ({ client, serverId: "home", account });
const saved = title => ({ ...row, novi_curated_torrents: { title } });
function dependencies(results, files) {
  const cachedFiles = async hashes => new Map(hashes.filter(id => files[id]).map(id => [id, files[id]]));
  return { tvdb: { getTitle: async () => movie, englishTranslation: async () => null }, cachedFiles, torbox: { cachedFiles },
    search: async () => ({ providers: [{ status: "ok" }], results: results.map(([title, digit]) => ({ title, sourceUrl: magnet(digit), protocol: "native", categories: [], seeders: 50, size: 2_000_000_000 })) }) };
}
const files = { [hash("a")]: [file("Example.2020.1080p.HDTS.mkv")], [hash("b")]: [file("Example.2020.1080p.mkv")] };

test("retry replaces a flagged link with a clean cached release and skips the current one", async () => {
  const client = fakeClient({ novi_curated_torrent_picks: [saved("Example 2020 1080p HDTS")] });
  const deps = dependencies([["Example 2020 1080p BluRay", "a"], ["Example 2020 1080p WEB-DL", "b"], ["Example 2020 1080p BluRay x264", "c"]], files);
  const [result] = await retryTitle(connection(client), { mediaType: "movie", tvdbId: 7 }, deps);
  assert.equal(result.status, "replaced");
  assert.equal(client.calls[0][0], "novi_change_title_links");
  assert.equal(client.calls[0][1].p_change.block, undefined, "the replaced link stays available");
  assert.equal(client.calls[0][1].p_change.picks[0].hash, hash("b"), "the current link and the uncached release are both passed over");
  const dry = fakeClient({ novi_curated_torrent_picks: [saved("Example 2020 1080p HDTS")] });
  assert.equal((await retryTitle(connection(dry), { mediaType: "movie", tvdbId: 7 }, { ...deps, dryRun: true }))[0].status, "replaced");
  assert.deepEqual(dry.calls, []);
});

test("retry keeps the current link when nothing better is cached", async () => {
  const client = fakeClient({ novi_curated_torrent_picks: [saved("Example 2020 1080p HDTS")] });
  const [result] = await retryTitle(connection(client), { mediaType: "movie", tvdbId: 7 }, dependencies([["Example 2020 1080p BluRay", "a"]], files));
  assert.equal(result.status, "kept");
  assert.deepEqual(client.calls, []);
});

test("titles with a manually saved version of any edition are never checked or replaced", async () => {
  const manual = [{ media_type: "movie", tvdb_id: 7, season: 0, episode: 0, edition: "extended" }];
  const deps = dependencies([["Example 2020 1080p WEB-DL", "b"]], files);
  for (const picks of [[saved("Example 2020 1080p HDTS")], []]) {
    const client = fakeClient({ novi_curated_torrent_picks: picks, novi_saved_media_versions: manual });
    assert.equal((await retryTitle(connection(client), { mediaType: "movie", tvdbId: 7 }, deps))[0].status, "manual");
    assert.deepEqual(client.calls, []);
  }
  const audit = await auditLinks(connection(fakeClient({ novi_curated_torrent_picks: [saved("Example 2020 1080p HDTS")], novi_saved_media_versions: manual })), deps);
  assert.deepEqual([audit.flagged.length, audit.manual], [0, 1]);
});

test("a title without a saved link gets its first one", async () => {
  const client = fakeClient({});
  const [result] = await retryTitle(connection(client), { mediaType: "movie", tvdbId: 7 }, dependencies([["Example 2020 1080p WEB-DL", "b"]], files));
  assert.equal(result.status, "added");
  assert.equal(client.calls[0][0], "novi_publish_curation_gaps");
});

test("titles resolve from an ID, a link or one exact name", async () => {
  assert.deepEqual(parseTitleReference("367283"), { mediaType: "movie", tvdbId: 367283, explicit: false });
  assert.deepEqual(parseTitleReference("series:81189"), { mediaType: "series", tvdbId: 81189, explicit: true });
  assert.deepEqual(parseTitleReference("https://thetvdb.com/dereferrer/movie/367283"), { mediaType: "movie", tvdbId: 367283, explicit: true });
  assert.deepEqual(parseTitleReference("https://thetvdb.com/movies/artificial-2026"), { mediaType: "movie", slug: "artificial-2026", explicit: true });
  assert.equal(parseTitleReference("Smile (2022)"), null);
  const catalog = [{ mediaType: "movie", tvdbId: 1, name: "Smile", year: "2022" }, { mediaType: "movie", tvdbId: 2, name: "Smile", year: "1975" },
    { mediaType: "movie", tvdbId: 3, name: "Smile 2", year: "2024" }, { mediaType: "movie", tvdbId: 4, name: "1917", year: "2019" }];
  const tvdb = { findTitles: async query => catalog.filter(item => item.name.startsWith(query)), getTitle: async (mediaType, tvdbId) => ({ mediaType, tvdbId, name: "By ID", year: null }) };
  assert.equal((await resolveTitle(tvdb, "Smile (2022)")).tvdbId, 1);
  assert.match((await resolveTitle(tvdb, "Smile")).error, /Several titles match/);
  assert.match((await resolveTitle(tvdb, "Unknown film")).error, /No exact match/);
  assert.match((await resolveTitle(tvdb, "1917")).error, /also a title/);
  assert.equal((await resolveTitle(tvdb, "movie:1917")).tvdbId, 1917);
});

test("only one cleanup runs at a time and it can be stopped", async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const client = fakeClient({ novi_curated_torrent_picks: [saved("Example 2020 1080p HDTS")] });
  const jobs = createCleanupJobs(async () => { await gate; return { connection: connection(client), deps: dependencies([], files) }; });
  assert.equal(jobs.retry([{ mediaType: "movie", tvdbId: 7 }]), true);
  assert.equal(jobs.audit(), false);
  jobs.stop();
  release();
  while (jobs.state().running) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(jobs.state().results, []);
});

test("the retry migration replaces one title of a pack and refuses manual versions", async () => {
  const db = freshPGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    for (const name of ["202611070001_torrent_curation", "202611070003_curated_link_dashboard", "202611160002_saved_media_versions", "202612280001_retry_curated_link", "202612280001_retry_curated_link"]) {
      await db.exec(await readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), "utf8"));
    }
    const pick = (digit, tvdbId, extra = {}) => ({ media_type: "movie", tvdb_id: tvdbId, scope: 0, coverage: [], preset: "balanced", hash: hash(digit), magnet: magnet(digit),
      title: "Fixture " + digit, size: 1000, score: 100, observed_at: "2026-12-28", ...extra });
    await db.exec("set role service_role");
    await db.query("select public.novi_publish_curated_torrents('home', $1)", [JSON.stringify([pick("a", 1), pick("a", 2)])]);
    const expected = { scope: 0, preset: "balanced", observed_at: "2026-12-28", coverage: [] };
    const retry = (tvdbId, next, wanted = expected) => db.query("select public.novi_retry_curated_link('home',$1,'movie',$2,$3,$4,$5) as count",
      [account, tvdbId, hash("a"), JSON.stringify(wanted), JSON.stringify(next)]);
    const links = async () => (await db.query("select tvdb_id, left(hash, 1) as link from public.novi_curated_torrent_picks order by tvdb_id")).rows;
    // A lower score is fine: the title was retried on purpose.
    assert.equal((await retry(1, pick("b", 1, { score: 5 }))).rows[0].count, 1);
    assert.deepEqual(await links(), [{ tvdb_id: 1, link: "b" }, { tvdb_id: 2, link: "a" }]);
    await assert.rejects(retry(1, pick("c", 1)), /changed during search/);
    await assert.rejects(retry(2, pick("c", 2), { ...expected, observed_at: "2026-12-01" }), /changed during search/);
    await assert.rejects(retry(2, pick("a", 2)), /does not match/);
    await assert.rejects(retry(2, pick("c", 3)), /does not match/);
    // The retired release cannot come back for that title.
    assert.equal((await db.query("select public.novi_publish_curated_torrents('home', $1) as count", [JSON.stringify([pick("a", 1, { score: 900 })])])).rows[0].count, 0);

    await db.exec("reset role; set session_replication_role = replica;");
    const columns = (await db.query("select column_name, data_type from information_schema.columns where table_schema='public' and table_name='novi_saved_media_versions' and is_nullable='NO' and column_default is null")).rows;
    const values = { server_id: "home", account_scope: account, media_type: "movie", tvdb_id: 2, season: 0, episode: 0, edition: "extended", hash: hash("d"), label: "Extended", file_path: "Movie.mkv" };
    const required = [...new Set([...columns.map(column => column.column_name), "edition"])];
    await db.query(`insert into public.novi_saved_media_versions (${required.join(",")}) values (${required.map((_, index) => `$${index + 1}`).join(",")})`,
      required.map(name => values[name] ?? (columns.find(column => column.column_name === name).data_type === "uuid" ? "00000000-0000-4000-8000-000000000001" : 1)));
    await db.exec("set session_replication_role = origin; set role service_role");
    await assert.rejects(retry(2, pick("c", 2)), /manually saved version/);
    assert.deepEqual((await links())[1], { tvdb_id: 2, link: "a" });
    await db.exec("reset role; set role anon");
    await assert.rejects(retry(2, pick("c", 2)), /permission denied/);
  } finally { await db.close(); }
});
