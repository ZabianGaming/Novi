import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { findCachedRelease } from "../modules/acquisition/cache-priority.ts";
import { magnetInfoHash, torrentInfoHash } from "../modules/acquisition/torrent-hash.ts";
import { TorBoxClient } from "../modules/torbox/client.ts";

const a = "a".repeat(40), b = "b".repeat(40), c = "c".repeat(40);
const candidate = (hash) => ({ title: hash, sourceUrl: `magnet:?xt=urn:btih:${hash}` });
const resolve = async (candidate) => ({ magnet: candidate.sourceUrl });

test("cached releases outrank uncached releases while preserving rank among cache hits", async () => {
  const ranked = [candidate(a), candidate(b), candidate(c)];
  let checked;
  const result = await findCachedRelease(ranked, resolve, async (hashes) => { checked = hashes; return new Set([b, c]); });
  assert.deepEqual(checked, [a, b, c]);
  assert.equal(result.selected.candidate, ranked[1]);
  assert.equal(result.selected.source.magnet, ranked[1].sourceUrl);
});

test("a cache miss does not add torrents and exposes the resolved fallback source", async () => {
  const item = { title: "Torrent file", sourceUrl: "https://fixture.test/file.torrent" };
  const source = { magnet: `magnet:?xt=urn:btih:${a}` };
  const result = await findCachedRelease([item], async () => source, async () => new Set());
  assert.equal(result.selected, null); assert.equal(result.resolved.get(item), source);
});

test("cached verification checks only the top ten distinct releases and excludes failed checks from fallback", async () => {
  const hashes = Array.from({ length: 12 }, (_, index) => index.toString(16).padStart(40, "0"));
  const ranked = [candidate(hashes[0]), ...hashes.map(candidate)];
  const result = await findCachedRelease(ranked, resolve, async () => new Set(hashes), new Set(), 3, async entries => {
    assert.deepEqual(entries.map(entry => entry.hash), hashes.slice(0, 10));
    return new Map([[hashes[2], 1]]);
  });
  assert.equal(result.selected.candidate, ranked[3]);
  assert.ok(result.excluded.has(ranked[0]));
  assert.ok(result.excluded.has(ranked.at(-1)));
});

test("a top-ranked cached magnet skips slower indexer source lookups", async () => {
  const first = candidate(a);
  const result = await findCachedRelease([first, { sourceUrl: "https://fixture.test/slow" }], async (item) => {
    assert.equal(item, first); return resolve(item);
  }, async () => new Set([a]));
  assert.equal(result.selected.candidate, first);
});

test("failed source resolution does not prevent checking other eligible releases", async () => {
  const broken = { title: "Unavailable", sourceUrl: "https://fixture.test/broken" };
  const ranked = [broken, candidate(b)];
  const result = await findCachedRelease(ranked, async (item) => { if (item === broken) throw new Error("Indexer offline"); return resolve(item); }, async () => new Set([b]));
  assert.equal(result.selected.candidate, ranked[1]);
  assert.ok(result.excluded.has(broken));
  assert.ok(!result.resolved.has(broken));
});

test("source lookups are bounded and direct magnets remain checkable", async () => {
  let resolved = 0;
  const items = [...Array.from({ length: 20 }, (_, id) => ({ sourceUrl: `https://fixture.test/${id}` })), candidate(b)];
  const result = await findCachedRelease(items, async (item) => { if (item.sourceUrl.startsWith("magnet:")) return resolve(item); resolved++; return {}; }, async () => new Set([b]));
  assert.equal(resolved, 12); assert.equal(result.selected.candidate, items[20]);
});

test("magnet hex, URL-encoded and base32 hashes normalize consistently", () => {
  assert.equal(magnetInfoHash(`magnet:?xt=urn:btih:${a.toUpperCase()}`), a);
  assert.equal(magnetInfoHash(`magnet:?xt=${encodeURIComponent(`urn:btih:${a}`)}`), a);
  assert.equal(magnetInfoHash("magnet:?xt=urn:btih:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"), "0".repeat(40));
  assert.equal(magnetInfoHash("https://fixture.test/file"), null);
});

test("torrent hashes use the original info dictionary bytes and reject malformed payloads", async () => {
  const info = "d6:lengthi1e4:name4:teste";
  const bytes = new TextEncoder().encode(`d8:announce3:url4:info${info}e`);
  assert.equal(await torrentInfoHash(bytes), createHash("sha1").update(info).digest("hex"));
  for (const text of ["d4:info99:short", "d4:infoi1ee", "de", `d4:info${info}4:info${info}e`, `d4:info${info}eextra`]) assert.equal(await torrentInfoHash(new TextEncoder().encode(text)), null);
});

test("TorBox cache checks batch and validate responses without submitting torrents", async () => {
  const previous = process.env.TORBOX_API_KEY; process.env.TORBOX_API_KEY = "fixture-key";
  const requests = [];
  try {
    const hashes = Array.from({ length: 101 }, (_, index) => index.toString(16).padStart(40, "0"));
    const client = new TorBoxClient(async (input, init) => {
      const url = new URL(input); requests.push({ url, method: init.method });
      return Response.json({ success: true, data: { [hashes[0]]: { hash: hashes[0], size: 123 }, [hashes[100]]: { hash: hashes[100] }, [a]: { hash: a }, [hashes[1]]: false } });
    });
    assert.deepEqual([...await client.cachedHashes([...hashes, hashes[0], "invalid"])], [hashes[0], hashes[100]]);
    assert.equal(requests.length, 2);
    assert.ok(requests.every(({ url, method }) => method === "GET" && url.pathname.endsWith("/checkcached") && url.searchParams.get("format") === "object"));
    const invalid = new TorBoxClient(async () => Response.json({ success: true, data: [] }));
    await assert.rejects(invalid.cachedHashes([a]), /invalid cache response/);
    assert.deepEqual([...await client.cachedHashes([])], []);
  } finally { if (previous === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previous; }
});


test("rejected hashes cannot be reselected through indexer aliases or torrent pages", async () => {
  const alias = { title: "Short indexer alias", sourceUrl: "https://fixture.test/page" };
  const direct = candidate(a), good = candidate(b);
  const checks = [];
  const result = await findCachedRelease([direct, alias, good], async item => item === alias ? { magnet: `magnet:?xt=urn:btih:${a}` } : resolve(item), async hashes => { checks.push(...hashes); return new Set([a, b]); }, new Set([a]));
  assert.equal(result.selected.candidate, good);
  assert.ok(result.excluded.has(alias)); assert.ok(result.excluded.has(direct));
  assert.ok(!checks.includes(a));
});

test("an excluded resolved hash is also marked in an uncached fallback result", async () => {
  const alias = { title: "Alias", sourceUrl: "https://fixture.test/page" };
  const result = await findCachedRelease([alias], async () => ({ magnet: `magnet:?xt=urn:btih:${a}` }), async () => new Set(), new Set([a]));
  assert.equal(result.selected, null); assert.ok(result.excluded.has(alias));
});
