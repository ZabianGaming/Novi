import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { detectEdition, editionMatches, isMainVideo, mappedFile, parseMediaTarget } from "../modules/acquisition/saved-media-types.ts";

test("edition evidence distinguishes cuts from quality and refuses unlabeled alternate-cut fallback", () => {
  assert.equal(detectEdition("Movie.2020.4K.Remastered.mkv"), "unknown");
  assert.equal(detectEdition("Movie.2020.Director's.Cut.1080p.mkv"), "directors-cut");
  assert.equal(detectEdition("Movie.2020.Extended.mkv"), "extended");
  assert.equal(editionMatches("Movie.2020.1080p", "extended"), false);
  assert.equal(editionMatches("Movie.2020.Theatrical.1080p", "extended"), false);
  assert.equal(editionMatches("Movie.2020.EXTENDED.2160p", "extended"), true);
  assert.equal(editionMatches("Movie.2020.1080p", "theatrical"), true);
  assert.equal(editionMatches("Movie.2020.Extended.1080p", "theatrical"), false);
});

test("manual mappings require the same torrent and an unambiguous safe file, even when IDs change", () => {
  const version = { hash: "a".repeat(40), file_path: "pack/Movie.Extended.mkv", file_size: 100 };
  const file = { id: 7, name: version.file_path, size: 100, streamable: true };
  assert.equal(mappedFile(version, { hash: version.hash, files: [file] }).id, 7);
  assert.equal(mappedFile(version, { hash: "b".repeat(40), files: [file] }), null);
  assert.equal(mappedFile(version, { hash: version.hash, files: [{ ...file, size: 101 }] }), null);
  assert.equal(mappedFile(version, { hash: version.hash, files: [file, { ...file, id: 9 }] }), null);
  assert.equal(mappedFile(version, { hash: version.hash, files: [{ ...file, streamable: false }] }), null);
  assert.equal(isMainVideo({ name: "Extras/featurette.mp4", streamable: true }), false);
  assert.equal(isMainVideo({ name: "Movie.exe", streamable: true }), false);
});

test("catalog targets accept specials and reject incomplete, negative or forged episode identities", () => {
  assert.deepEqual(parseMediaTarget({ mediaType: "series", tvdbId: 7, season: 0, episode: 1 }), { mediaType: "series", tvdbId: 7, season: 0, episode: 1 });
  for (const value of [{ mediaType: "movie", tvdbId: -1 }, { mediaType: "series", tvdbId: 7, season: 1 }, { mediaType: "movie", tvdbId: 7, season: 1, episode: 1 }]) assert.throws(() => parseMediaTarget(value));
});

test("saved versions deduplicate movie packs, retain editions/encodings, isolate accounts, and roll back invalid batches", async () => {
  const db = freshPGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls");
    const sql = await readFile(new URL("../supabase/migrations/202611160002_saved_media_versions.sql", import.meta.url), "utf8");
    await db.exec(sql); await db.exec(sql); await db.exec("set role service_role");
    const hash = "a".repeat(40), account = "b".repeat(64);
    const source = { hash, magnet: `magnet:?xt=urn:btih:${hash}`, title: "Movie pack", size: 10000 };
    const version = (id, edition, file, extra = {}) => ({ media_type: "movie", tvdb_id: id, season: 0, episode: 0, edition, label: edition,
      file_path: file, file_size: 100, torrent_id: 12, file_id: Number(file.match(/\d+/)?.[0] ?? 0), ...extra });
    const save = (rows, preferred = false, server = "home", scope = account) => db.query("select novi_save_media_versions($1,$2,$3,$4,$5)", [server, scope, source, rows, preferred]);
    await save([version(1, "theatrical", "1-1080p.mkv"), version(1, "theatrical", "2-2160p.mkv")], true);
    await save([version(1, "extended", "3-1080p.mkv"), version(1, "extended", "4-2160p.mkv")]);
    await save([version(2, "theatrical", "5-1080p.mkv")]);
    assert.equal((await db.query("select count(*)::int as n from novi_saved_media_torrents")).rows[0].n, 1);
    assert.equal((await db.query("select count(*)::int as n from novi_saved_media_versions")).rows[0].n, 5);
    assert.equal((await db.query("select edition from novi_saved_media_preferences")).rows[0].edition, "theatrical");
    const original = (await db.query("select id from novi_saved_media_versions where file_path='1-1080p.mkv'")).rows[0].id;
    await save([version(1, "theatrical", "1-1080p.mkv", { label: "Reviewed version" })]);
    assert.equal((await db.query("select id from novi_saved_media_versions where file_path='1-1080p.mkv'")).rows[0].id, original);
    await assert.rejects(save([version(3, "extended", "6.mkv"), version(4, "extended", "7.mkv")], true), /Mixed saved version target/);
    assert.equal((await db.query("select count(*)::int as n from novi_saved_media_versions where tvdb_id in (3,4)")).rows[0].n, 0);
    await save([version(1, "extended", "3-1080p.mkv")], true, "preview");
    await save([version(1, "extended", "3-1080p.mkv")], true, "home", "c".repeat(64));
    await db.query("delete from novi_saved_media_versions where server_id='home' and account_scope=$1 and id=$2", [account, original]);
    assert.equal((await db.query("select count(*)::int as n from novi_saved_media_versions where tvdb_id=2")).rows[0].n, 1);
    assert.equal((await db.query("select count(*)::int as n from novi_saved_media_torrents")).rows[0].n, 3);
    await save([version(7, "unknown", "show/S01E01.mkv", { media_type: "series", season: 1, episode: 1 }), version(7, "unknown", "show/S01E02.mkv", { media_type: "series", season: 1, episode: 2 })], true);
    assert.equal((await db.query("select count(*)::int as n from novi_saved_media_versions where media_type='series' and season=1 and episode=3")).rows[0].n, 0, "future episodes have no invented mapping");
    const tvVersion = (episode, file) => version(8, "unknown", file, { media_type: "series", season: 1, episode, file_id: episode - 1 });
    for (const episode of [3, 4, 5]) {
      const hash = String(episode).repeat(40);
      await db.query("select novi_save_media_versions($1,$2,$3,$4,false)", ["home", account, { hash, magnet: `magnet:?xt=urn:btih:${hash}`, title: `Episode ${episode}`, size: 100 }, [tvVersion(episode, `Single.S01E${episode}.mkv`)]]);
    }
    const originals = (await db.query("select id,hash,file_path from novi_saved_media_versions where tvdb_id=8 order by episode")).rows;
    const packHash = "6".repeat(40), packRows = Array.from({ length: 20 }, (_, i) => tvVersion(i + 1, `Pack.S01E${i + 1}.mkv`));
    const packArgs = ["home", account, { hash: packHash, magnet: `magnet:?xt=urn:btih:${packHash}`, title: "Season pack", size: 2000 }, packRows];
    await db.query("select novi_save_media_versions($1,$2,$3,$4,false)", packArgs);
    await db.query("select novi_save_media_versions($1,$2,$3,$4,false)", packArgs);
    assert.equal((await db.query("select count(*)::int as n from novi_saved_media_versions where tvdb_id=8")).rows[0].n, 23, "season packs add alternate mappings and re-saving the same pack is idempotent");
    assert.deepEqual((await db.query("select id,hash,file_path from novi_saved_media_versions where tvdb_id=8 and hash<>$1 order by episode", [packHash])).rows, originals, "individual episode links and IDs are preserved");
    await db.exec("reset role; set role authenticated");
    await assert.rejects(db.query("select * from novi_saved_media_versions"), /permission denied/);
    await assert.rejects(save([version(1, "extended", "3-1080p.mkv")]), /permission denied/);
  } finally { await db.close(); }
});
