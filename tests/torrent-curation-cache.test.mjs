import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { cachePicks } from "../scripts/torrent-curation-cache.mjs";

const pick = digit => ({ hash: digit.repeat(40), magnet: "magnet:?xt=urn:btih:" + digit.repeat(40), title: digit });

test("cache preview never submits and real batches skip cached, active, queued and duplicate picks", async () => {
  const dir = mkdtempSync(join(tmpdir(), "novi-cache-picks-"));
  const path = join(dir, "scan.sqlite");
  const db = new DatabaseSync(path);
  try {
    db.exec("CREATE TABLE targets (position INTEGER, status TEXT, result TEXT)");
    db.prepare("INSERT INTO targets VALUES (1, 'partial', ?)").run(JSON.stringify({ selections: [..."abcdee"].map(pick) }));
  } finally { db.close(); }
  const submitted = [], logs = [];
  const client = {
    cachedHashes: async hashes => {
      assert.equal(hashes.length, 5);
      return new Set([pick("a").hash]);
    },
    listDownloads: async () => [pick("b")],
    queuedTorrentHashes: async () => new Set([pick("c").hash]),
    createTorrent: async (magnet, cachedOnly) => {
      assert.equal(cachedOnly, false);
      submitted.push(magnet);
      return { jobId: "12" };
    },
  };
  try {
    await cachePicks(path, client, { submit: false, limit: 1, log: line => logs.push(line) });
    assert.deepEqual(submitted, []);
    assert.ok(logs.includes('Would submit: "d"'));
    assert.ok(logs[0].includes("2 eligible"));
    await cachePicks(path, client, { submit: true, limit: 1, log: () => {} });
    assert.deepEqual(submitted, [pick("d").magnet]);
    client.createTorrent = async () => { throw Object.assign(new Error("provider detail"), { status: 429 }); };
    await assert.rejects(cachePicks(path, client, { submit: true, limit: 2, log: () => {} }), /stopped after 0 accepted \(HTTP 429\)/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
