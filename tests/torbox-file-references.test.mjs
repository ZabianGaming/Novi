import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { collectFileReferences, syncFileReferences } from "../Curator/torrent-curation-references.mjs";

test("backfill uses the real account IDs and maps each pack file to its own title", async () => {
  const movieHash = "a".repeat(40), seriesHash = "b".repeat(40);
  const movie = tvdb_id => ({ media_type: "movie", tvdb_id, hash: movieHash });
  const files = names => names.map((name, id) => ({ name, id, streamable: true }));
  const result = await collectFileReferences(
    [movie(1), movie(2), { media_type: "series", tvdb_id: 3, hash: seriesHash, coverage: [10001, 10002, 10003] }],
    [
      { hash: movieHash, ready: true, id: 51, files: files(["First.Film.2020.mkv", "Second.Film.2022.mkv"]) },
      { hash: seriesHash, ready: true, id: 72, files: files(["Show.S01E01.mkv", "Show.S01E02.mkv", "Sample/Show.S01E03.mkv"]) },
    ],
    async id => id === 1 ? { name: "First Film", year: "2020" } : { name: "Second Film", year: "2022" },
  );
  assert.deepEqual(result.map(({ item_key, torrent_id, file_id }) => [item_key, torrent_id, file_id]), [
    ["item_movie_tvdb_1", 51, 0], ["item_movie_tvdb_2", 51, 1],
    ["item_series_tvdb_3_s1_e1", 72, 0], ["item_series_tvdb_3_s1_e2", 72, 1],
  ]);
});

test("publish backfill verifies newly returned account IDs before updating the selected server", async () => {
  const previousKey = process.env.TORBOX_API_KEY;
  process.env.TORBOX_API_KEY = "fixture-account";
  const hash = "a".repeat(40), other = "b".repeat(40);
  const writes = [];
  const query = {
    select: () => query, eq: () => query, order: () => query,
    range: async () => ({ data: [{ media_type: "movie", tvdb_id: 1, hash }] }),
    upsert: (rows, options) => {
      writes.push({ rows, options });
      return { abortSignal: async () => ({ error: null }) };
    },
  };
  const torbox = {
    listDownloads: async () => [],
    getDownload: async id => ({
      id, ready: true, hash, files: [{ id: 3, name: "First.Film.2020.mkv", streamable: true }],
    }),
  };
  try {
    const count = await syncFileReferences({ from: () => query }, "preview", torbox,
      { getTitle: async () => ({ name: "First Film", year: "2020" }) }, async (_picks, _downloads, accepted) => {
        accepted({ id: 73, hash: other });
        accepted({ id: 74, hash });
      });
    assert.equal(count, 1);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].options.ignoreDuplicates, false);
    assert.deepEqual(writes[0].rows.map(row => [row.server_id, row.torrent_id, row.file_id]), [["preview", 74, 3]]);
  } finally {
    if (previousKey === undefined) delete process.env.TORBOX_API_KEY;
    else process.env.TORBOX_API_KEY = previousKey;
  }
});

test("reference migration separates server and account and protects browser roles", async () => {
  const db = freshPGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    const migration = await readFile(new URL("../supabase/migrations/202611070002_torbox_file_references.sql", import.meta.url), "utf8");
    await db.exec(migration);
    await db.exec(migration);
    await db.exec("set role service_role;");
    const insert = (server, account, id) => db.query("insert into novi_torbox_file_references values ($1,$2,'item_movie_tvdb_1',$3,$4,0)",
      [server, account.repeat(64), "a".repeat(40), id]);
    await insert("home", "a", 15);
    await insert("home", "b", 16);
    await insert("preview", "a", 17);
    await assert.rejects(insert("home", "a", 18), /duplicate key/);
    await db.exec("reset role; set role authenticated;");
    await assert.rejects(db.query("select * from novi_torbox_file_references"), /permission denied/);
  } finally { await db.close(); }
});
