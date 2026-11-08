import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { CACHE_HOURLY_LIMIT, cachePicks, openCacheBudget } from "../scripts/torrent-curation-cache.mjs";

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
  const budget = openCacheBudget(join(dir, "budget.sqlite"), "test");
  try {
    await cachePicks(path, client, { submit: false, limit: 1, log: line => logs.push(line) });
    assert.deepEqual(submitted, []);
    assert.ok(logs.includes('Would submit: "d"'));
    assert.ok(logs[0].includes("2 eligible"));
    await cachePicks(path, client, { submit: true, limit: 1, budget, log: () => {} });
    assert.deepEqual(submitted, [pick("d").magnet]);
    client.createTorrent = async () => { throw Object.assign(new Error("provider detail"), { status: 429 }); };
    await assert.rejects(cachePicks(path, client, { submit: true, limit: 2, budget, log: () => {} }), /stopped after 0 accepted \(HTTP 429\)/);
    const transfers = [], reservations = [], accepted = [];
    client.cachedHashes = async () => new Set([pick("a").hash]);
    client.createTorrent = async (magnet, cachedOnly) => { transfers.push([magnet, cachedOnly]); return { jobId: "34" }; };
    await cachePicks(path, client, {
      submit: true, limit: 1, addCached: true, queueUncached: true,
      allowedHashes: new Set([pick("a").hash, pick("d").hash, pick("e").hash]),
      budget: { reserve: hash => { reservations.push(hash); return {}; } },
      onAccepted: receipt => accepted.push(receipt), log: () => {},
    });
    assert.deepEqual(transfers, [[pick("a").magnet, true], [pick("d").magnet, false]]);
    assert.deepEqual(reservations, [pick("d").hash]);
    assert.deepEqual(accepted, [{ hash: pick("a").hash, id: 34 }, { hash: pick("d").hash, id: 34 }]);
  } finally { budget.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("the rolling budget survives reopening and separates API keys", () => {
  const dir = mkdtempSync(join(tmpdir(), "novi-cache-budget-"));
  const path = join(dir, "budget.sqlite");
  let stamp = 10_000_000;
  const budget = openCacheBudget(path, "first", () => stamp);
  const reopened = openCacheBudget(path, "first", () => stamp);
  const other = openCacheBudget(path, "second", () => stamp);
  try {
    assert.deepEqual(budget.reserve("0"), {});
    assert.deepEqual(reopened.reserve("0"), { alreadyAttempted: true });
    for (let i = 1; i < CACHE_HOURLY_LIMIT; i++) assert.deepEqual(reopened.reserve(String(i)), {});
    assert.deepEqual(budget.reserve("extra"), { retryAt: stamp + 3_600_000 });
    assert.deepEqual(other.reserve("extra"), {});
    stamp += 3_600_000;
    assert.deepEqual(reopened.reserve("extra"), {});
  } finally {
    budget.close();
    reopened.close();
    other.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
