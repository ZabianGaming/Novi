import assert from "node:assert/strict";
import { test } from "node:test";
import { recordCuratedAdds, replacedTorrents } from "../Curator/torrent-curation-torbox.mjs";
import { finishPackMisses, packMisses, packMissOutcome } from "../Curator/torrent-curation-pack-requests.mjs";

const hash = digit => digit.repeat(40);
const download = (id, digit, names, ready = true) => ({ id, hash: hash(digit), ready, files: names.map((name, index) => ({ id: index, name, size: 1, streamable: true })) });

test("only torrents a ready, published pack fully covers are marked superseded", () => {
  const replacements = [{ pack: hash("a"), replaced: [hash("b"), hash("c"), hash("d"), hash("e")], coverage: [10001, 10002] }];
  const downloads = [
    download(1, "a", ["Show.S01E01.mkv", "Show.S01E02.mkv"]),
    download(2, "b", ["Show.S01E01.mkv"]),
    download(3, "c", ["Show.S01E02.mkv", "Show.S01E03.mkv"]),
    download(4, "d", ["Show.S01E02.mkv"]),
    download(5, "e", ["Show.S01E02.mkv"]),
  ];
  assert.deepEqual(replacedTorrents(replacements, downloads, new Set([hash("a"), hash("e")])), [2, 4],
    "a torrent holding an uncovered episode or still used by a pick is kept");
  assert.deepEqual(replacedTorrents(replacements, [{ ...downloads[0], ready: false }, ...downloads.slice(1)], new Set()), [],
    "nothing is retired until the pack is ready in the account");
});

test("curated adds are recorded with the curated purpose", async () => {
  const calls = [];
  const client = { rpc: async (name, args) => { calls.push([name, args]); return { error: null }; } };
  assert.equal(await recordCuratedAdds(client, "server", "f".repeat(64), [{ id: 7, hash: hash("a") }, { id: 0, hash: hash("b") }]), 1);
  assert.deepEqual(calls, [["novi_record_torbox_added_torrent",
    { p_server: "server", p_account: "f".repeat(64), p_torrent_id: 7, p_hash: hash("a"), p_purpose: "curated" }]]);
});

test("hosted pack misses match the scan preset and skip recent unfinished requests", () => {
  const now = Date.parse("2026-12-24T12:00:00Z");
  const row = (tvdb_id, outcome, preset = "balanced", requested_at = "2026-12-20T00:00:00Z") =>
    ({ tvdb_id, season: 1, outcome, ended: false, requested_at, profile: { preset, gbPerHour: 1 } });
  const rows = [row(1, "no-pack"), row(2, "not-ready"), row(3, "adopted"), row(4, "no-pack", "cinema"),
    row(5, null), row(6, null, "balanced", "2026-12-24T06:00:00Z")];
  assert.deepEqual(packMisses(rows, "balanced", now).map(miss => miss.tvdb_id), [1, 2, 5]);
});

test("pack miss outcomes follow the scan result", async () => {
  const target = (status, result) => ({ status, result: JSON.stringify(result) });
  const pack = { scope: "season:2", tier: "partial", coverage: [20001, 20002] };
  assert.deepEqual(packMissOutcome(target("done", { selections: [pack], ended: false }), 2), { outcome: "adopted", tier: "partial", ended: false });
  assert.deepEqual(packMissOutcome(target("partial", { selections: [pack], ended: true }), 1), { outcome: "no-pack", tier: null, ended: true });
  assert.deepEqual(packMissOutcome(target("covered", { selections: [], skipReason: "cached" }), 1), { outcome: "already-covered", tier: null, ended: null });
  assert.equal(packMissOutcome(target("failed", { selections: [] }), 1), null);
  assert.equal(packMissOutcome(undefined, 1), null);

  const calls = [];
  const client = { rpc: async (name, args) => { calls.push(args); return { error: null }; } };
  const targets = new Map([[9, target("done", { selections: [pack], ended: false })]]);
  assert.equal(await finishPackMisses(client, "server", "f".repeat(64), [{ tvdb_id: 9, season: 2, ended: null }, { tvdb_id: 8, season: 1 }], targets), 1);
  assert.deepEqual(calls[0], { p_server: "server", p_account: "f".repeat(64), p_tvdb_id: 9, p_season: 2, p_outcome: "adopted", p_tier: "partial", p_ended: false });
});
